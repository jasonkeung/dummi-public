import { randomUUID } from 'node:crypto';
import type { Data, Note, RemoteRunHandle, Run, RunEvent, Target, UiBlock } from '../shared/domain.js';
export type { RemoteRunHandle } from '../shared/domain.js';

export interface AdapterEvent {
  kind: string;
  payload: Data;
}

export interface HarnessInput {
  prompt: string;
  correlationToken: string;
  instructions: string;
  notes: Pick<Note, 'title' | 'body'>[];
}

export interface HarnessStatus {
  state: 'running' | 'completed' | 'failed' | 'cancelled';
  output?: string;
  uiBlocks?: UiBlock[];
  error?: string;
}

export interface HarnessAdapter {
  ensureReady(target: Target): Promise<{ sandboxId: string }>;
  submit(target: Target, input: HarnessInput): Promise<RemoteRunHandle>;
  status(remoteRun: RemoteRunHandle): Promise<HarnessStatus>;
  events(remoteRun: RemoteRunHandle, cursor?: number): Promise<{ events: AdapterEvent[]; nextCursor: number }>;
  steer(remoteRun: RemoteRunHandle, message: string): Promise<void>;
  interrupt(remoteRun: RemoteRunHandle): Promise<void>;
}

function requireConversation(handle: RemoteRunHandle) {
  if (!handle.conversationId) throw new Error('conversationId is required for a targeted harness operation.');
}

interface FakePrompt {
  input: string;
  startedAt: number;
  steering: string[];
  cancelled?: boolean;
  conversationId: string;
}

export class FakeHarnessAdapter implements HarnessAdapter {
  private prompts = new Map<string, FakePrompt>();

  constructor(private readonly delay = 350, private readonly clock = Date.now) {}

  restore(run: Run, events: RunEvent[]) {
    if (!run.remoteRun || this.prompts.has(run.remoteRun.promptId)) return;
    const timeline = events.filter(event => event.runId === run.id);
    const started = timeline.find(event => event.kind === 'running');
    this.prompts.set(run.remoteRun.promptId, {
      conversationId: run.remoteRun.conversationId,
      input: run.input,
      startedAt: Date.parse(started?.createdAt ?? run.updatedAt),
      steering: timeline.flatMap(event => event.kind === 'steered' ? [String(event.payload.message)] : []),
    });
  }

  forget(handle: RemoteRunHandle) {
    this.prompts.delete(handle.promptId);
  }

  async ensureReady(target: Target) {
    return { sandboxId: `fake-${target.id}` };
  }

  async submit(target: Target, input: HarnessInput) {
    const { sandboxId } = await this.ensureReady(target);
    const conversationId = randomUUID();
    const promptId = randomUUID();
    this.prompts.set(promptId, { conversationId, input: input.prompt, startedAt: this.clock(), steering: [] });
    return { sandboxId, conversationId, promptId };
  }

  private get(remoteRun: RemoteRunHandle) {
    requireConversation(remoteRun);
    const prompt = this.prompts.get(remoteRun.promptId);
    if (!prompt || prompt.conversationId !== remoteRun.conversationId) throw new Error('Unknown fake prompt handle.');
    return prompt;
  }

  async status(remoteRun: RemoteRunHandle): Promise<HarnessStatus> {
    const prompt = this.get(remoteRun);
    if (prompt.cancelled) return { state: 'cancelled' };
    if (this.clock() - prompt.startedAt < this.delay) return { state: 'running' };
    const steering = prompt.steering.length ? `\n\n**Steering received**\n${prompt.steering.join('\n')}` : '';
    return {
      state: 'completed',
      output: `**Local run complete**\n\n${prompt.input}${steering}`,
      uiBlocks: [{
        type: 'checklist', title: 'Run summary',
        items: [{ label: 'Prompt received', done: true }, { label: 'Local harness finished', done: true }],
      }],
    };
  }

  async events(remoteRun: RemoteRunHandle, cursor = 0) {
    const prompt = this.get(remoteRun);
    const events: AdapterEvent[] = [
      { kind: 'progress', payload: { message: 'Conversation ready' } },
    ];
    if (this.clock() - prompt.startedAt >= this.delay / 2) {
      events.push({ kind: 'progress', payload: { message: 'Preparing the response' } });
    }
    return { events: events.slice(cursor), nextCursor: events.length };
  }

  async steer(remoteRun: RemoteRunHandle, message: string) {
    this.get(remoteRun).steering.push(message);
  }

  async interrupt(remoteRun: RemoteRunHandle) {
    this.get(remoteRun).cancelled = true;
  }
}

export class BoatHarnessAdapter implements HarnessAdapter {
  readonly apiUrl: string;
  private readonly apiKey?: string;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.apiUrl = env.BOAT_API_URL ?? 'https://api.boat.dev';
    this.apiKey = env.BOAT_API_KEY;
  }

  private configured(sandboxId?: string) {
    if (!this.apiKey) throw new Error('BOAT_API_KEY is required for Boat targets.');
    if (!sandboxId) throw new Error('An explicit sandboxId is required for Boat targets.');
  }

  async ensureReady(target: Target): Promise<{ sandboxId: string }> {
    this.configured(target.sandboxId);
    throw new Error('Live Boat execution is reserved for Milestone 2.');
  }

  async submit(target: Target, _input: HarnessInput): Promise<RemoteRunHandle> {
    await this.ensureReady(target);
    throw new Error('Boat submission is reserved for Milestone 2.');
  }

  private unavailable(remoteRun: RemoteRunHandle): never {
    requireConversation(remoteRun);
    this.configured(remoteRun.sandboxId);
    throw new Error('Live Boat execution is reserved for Milestone 2.');
  }

  async status(remoteRun: RemoteRunHandle): Promise<HarnessStatus> {
    return this.unavailable(remoteRun);
  }

  async events(remoteRun: RemoteRunHandle, _cursor?: number): Promise<{ events: AdapterEvent[]; nextCursor: number }> {
    return this.unavailable(remoteRun);
  }

  async steer(remoteRun: RemoteRunHandle, _message: string): Promise<void> {
    return this.unavailable(remoteRun);
  }

  async interrupt(remoteRun: RemoteRunHandle): Promise<void> {
    return this.unavailable(remoteRun);
  }
}
