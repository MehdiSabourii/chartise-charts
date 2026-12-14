import type {
  EngineCapabilities,
  ExecutionHandlers,
  ExecutionRequest,
  ExecutionSession,
  PreparedScript,
  ScriptingEngine
} from '../../src/core/ports/ScriptingEngine';

/**
 * Extensible ScriptingEngine adapter seam for the Chartise public chart.
 *
 * Vela core is Apache-2.0 and intentionally ships without an embedded Pine runtime
 * (the official Pine addon `@luxalgo/vela-pinets` depends on AGPL-3.0 `pinets`).
 * This seam allows an approved, license-compatible engine factory to be plugged in
 * at runtime without bundling AGPL code into the public chart.
 */
export interface PublicScriptingAdapter {
  readonly language: string;
  readonly licenseNotice: string;
  createEngine: () => ScriptingEngine;
}

export class UnconfiguredPublicScriptingEngine implements ScriptingEngine {
  readonly language: string;
  readonly capabilities: EngineCapabilities = {
    streaming: false,
    visibleRange: false,
    inputs: false,
    props: false
  };

  constructor(language = 'pine') {
    this.language = language;
  }

  async prepare(_source: string, _instanceId: string): Promise<PreparedScript> {
    throw new Error(
      `No "${this.language}" scripting engine is configured for the public chart.`
    );
  }

  execute(_req: ExecutionRequest, _handlers: ExecutionHandlers): ExecutionSession {
    throw new Error(
      `No "${this.language}" scripting engine is configured for the public chart.`
    );
  }
}

export function createPublicScriptingSeam(
  adapter?: PublicScriptingAdapter
): { enabled: boolean; language: string; createEngine: () => ScriptingEngine } {
  if (!adapter) {
    return {
      enabled: false,
      language: 'pine',
      createEngine: () => new UnconfiguredPublicScriptingEngine('pine')
    };
  }
  return {
    enabled: true,
    language: adapter.language,
    createEngine: adapter.createEngine
  };
}
