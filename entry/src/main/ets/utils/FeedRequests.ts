// Feed quantities are product request policies; generated operations only encode their values.
export class HomeFeedRequests {
  static readonly resumeLimit: number = 6;
  private static readonly libraryLatestLimit: number = 12;
  private static readonly globalLatestLimit: number = 30;

  static latestLimit(parentId: string): number {
    return parentId ? HomeFeedRequests.libraryLatestLimit : HomeFeedRequests.globalLatestLimit;
  }
}

// Android requests the same candidate window with or without a series filter.
export class NextUpRequests {
  static readonly candidateLimit: number = 9;
}

// Complete episode queues page independently of home shelves and catalog synchronization.
export class EpisodeQueueRequests {
  static readonly pageItems: number = 200;
}
