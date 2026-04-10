import { IEngine } from './types';

export class EngineRegistry {
  private engines: IEngine[] = [];

  register(engine: IEngine): void {
    if (!this.engines.find(e => e.id === engine.id)) {
      this.engines.push(engine);
    }
  }

  getEngines(): IEngine[] {
    return this.engines;
  }

  findEngineForSource(sourceType: string, src: string): IEngine | null {
    // Exact type match check first
    if (sourceType && sourceType !== 'auto') {
      const match = this.engines.find(e => e.canPlayType(sourceType));
      if (match) {
        return match;
      }
      return null;
    }
    
    // Auto or fallback: test URL source string
    for (const engine of this.engines) {
      if (engine.canPlaySource(src)) {
        return engine;
      }
    }
    
    return null;
  }
}
