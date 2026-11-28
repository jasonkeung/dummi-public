import { createAgent, registerTools } from '@ui-sdk/react/agent';

let agent;

export function registerGalleryAgent() {
  agent ??= createAgent({ allow: ({ confirm }) => !confirm });
  return registerTools(agent, { allow: ({ confirm }) => !confirm });
}
