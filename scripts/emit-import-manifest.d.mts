export interface CrewAgent {
  id: string;
  name: string;
}
export function defaultImportFor(manifest: unknown, orchestratorId: string): string;
export function readOrchestratorId(source: string): string;
export function readAgentDeclaration(source: string, file?: string): CrewAgent | null;
export function readCrewAgents(dir?: string): CrewAgent[];
export function requiredEnvNames(envSchema: unknown): string[];
