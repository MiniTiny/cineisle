import { ReadFailure } from './Failures';
import { text } from './Strings';

export interface ErrorReport {
  readonly content: string;
}

export function readFailureText(reason: ReadFailure, unknown: string): string {
  if (reason.status !== undefined) { return text('http_failed', reason.status); }
  return text(reason.code || unknown);
}

// Scope captions are fixed resources. Never substitute a library, item or server name.
export enum ReadArea {
  Libraries = 'tab_library',
  Library = 'menu_collection',
  Favorites = 'favorites',
  Collection = 'media_collection',
  Actor = 'tab_actors',
  Movie = 'media_movie',
  Series = 'media_series',
  Season = 'media_season',
  Episode = 'media_episode',
  Detail = 'media_detail',
  Resume = 'continue_watching',
  NextUp = 'next_up',
  Latest = 'latest'
}

export class ReadErrorReport implements ErrorReport {
  readonly summary: string;
  readonly content: string;

  constructor(reason: ReadFailure, area: ReadArea) {
    this.summary = readFailureText(reason, 'read_error_unknown');
    this.content = text('read_error_report', text(area), this.summary);
  }

  static detail(error: Error, type: string): ReadErrorReport {
    let area = ReadArea.Detail;
    if (type === 'Movie') { area = ReadArea.Movie; }
    if (type === 'Series') { area = ReadArea.Series; }
    if (type === 'Season') { area = ReadArea.Season; }
    if (type === 'Episode') { area = ReadArea.Episode; }
    return new ReadErrorReport(new ReadFailure(error), area);
  }

  static home(reason: ReadFailure | undefined, id: string): ReadErrorReport | undefined {
    if (!reason) { return undefined; }
    const area = id === 'resume' ? ReadArea.Resume : id === 'nextup' ? ReadArea.NextUp :
      id === 'libraries' ? ReadArea.Libraries : ReadArea.Latest;
    return new ReadErrorReport(reason, area);
  }
}
