import { AppFailure, authorizationFailure, failureCode, ReadFailure } from './Failures';
import { text } from './Strings';

export interface ErrorReport {
  readonly content: string;
}

export function readFailureText(reason: ReadFailure, unknown: string): string {
  if (reason.status !== undefined) { return text('http_failed', reason.status); }
  return text(reason.code || unknown);
}

// Only localized, known playback reasons and validated HTTP statuses may leave the page.
// Credentials, local file problems and access restrictions keep their own recovery message.
export class PlaybackPreparationReport implements ErrorReport {
  readonly summary: string;
  readonly content: string;
  readonly shareable: boolean;

  constructor(error: Error, manualOffline: boolean = false) {
    const code = failureCode(error);
    const local = ['login_required', 'login_expired', 'permission_denied', 'play_not_allowed', 'offline_detail_missing',
      'next_not_downloaded', 'offline_mode_enabled', 'account_switching'].includes(code);
    const media = ['no_media_source', 'no_playable_episode', 'episode_order_unknown', 'episode_queue_failed',
      'html_response'].includes(code);
    this.shareable = !local && !authorizationFailure(error) &&
      !(error instanceof AppFailure && (error.category === 'storage' || error.status === 401 || error.status === 403));
    // The generic offline_mode_enabled message refers to synchronization, not playback.
    if (code === 'offline_mode_enabled') {
      this.summary = text(manualOffline ? 'offline_mode' : 'network_failed');
    } else {
      this.summary = local || media ? text(code) : readFailureText(new ReadFailure(error), 'read_error_unknown');
    }
    this.content = this.shareable ? text('read_error_report', text('play'), this.summary) : '';
  }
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
