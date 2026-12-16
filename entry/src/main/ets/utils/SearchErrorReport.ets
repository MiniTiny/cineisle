import { BrowseChoice, searchTypeChoices } from './Browse';
import { AppFailure, failureCode } from './Failures';
import { text } from './Strings';

// Only resource choices and a validated HTTP status may reach the system share sheet.
// In particular, never retain a request, raw message, response body, stack or search term.
export class SearchErrorReport {
  readonly summary: string;
  readonly content: string;

  constructor(error: Error, type: string) {
    const choice = searchTypeChoices.find((item: BrowseChoice) => item.value === type);
    this.summary = SearchErrorReport.reason(error);
    this.content = text('search_error_report', text(choice?.caption ?? 'search_type_all'), this.summary);
  }

  private static reason(error: Error): string {
    if (error instanceof AppFailure) {
      if (error.category === 'network') { return text('network_failed'); }
      const status = error.status;
      if (error.category === 'response' && error.failureCode === 'http_failed' &&
        status !== undefined && Number.isInteger(status) && status >= 400 && status <= 599) {
        return text('http_failed', status);
      }
    }
    const code = failureCode(error);
    if (code === 'network_failed') { return text('network_failed'); }
    if (code === 'api_response_invalid' || code === 'api_numeric_range' || code === 'api_parameter_invalid') {
      return text(code);
    }
    return text('search_error_unknown');
  }
}
