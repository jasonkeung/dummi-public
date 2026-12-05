import { createAgent, registerTools } from '@jasonkeung/design-system/agent';

let agent;

export function registerGalleryAgent() {
  agent ??= createAgent({ allow: ({ confirm }) => !confirm });
  return registerTools(agent, { allow: ({ confirm }) => !confirm });
}
