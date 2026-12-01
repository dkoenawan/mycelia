// The research port (#52 seam, #53 fills it). When a capture is too thin to
// carry a coherent note, the pipeline asks this port for sources that answer
// the plan's questions. There is no real implementation yet: `noResearch`
// answers null, so a thin capture takes the hold path until #53 lands. The
// plan step sees only the capture, because its questions reach the web here.

export interface ResearchRequest {
  /** What each planned topic must answer. */
  topics: readonly { title: string; questions: readonly string[] }[];
  /** What the capture leaves unanswered. */
  openQuestions: readonly string[];
}

export interface ResearchedSource {
  url: string;
  text: string;
}

export interface ResearchPort {
  /** Sources that answer the questions, or null when none could be had. Never throws for "nothing found". */
  research(req: ResearchRequest): Promise<ResearchedSource[] | null>;
}

export const noResearch: ResearchPort = { research: () => Promise.resolve(null) };

/** Test double: returns canned sources and records every request. */
export class FakeResearch implements ResearchPort {
  readonly requests: ResearchRequest[] = [];
  private readonly sources: ResearchedSource[] | null;

  constructor(sources: ResearchedSource[] | null) {
    this.sources = sources;
  }

  research(req: ResearchRequest): Promise<ResearchedSource[] | null> {
    this.requests.push(req);
    return Promise.resolve(this.sources);
  }
}
