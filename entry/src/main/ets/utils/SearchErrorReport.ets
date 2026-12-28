import { BrowseChoice, searchTypeChoices } from './Browse';
import { ErrorReport, readFailureText } from './ReadErrorReport';
import { ReadFailure } from './Failures';
import { text } from './Strings';

// Only resource choices and a validated HTTP status may reach the system share sheet.
// In particular, never retain a request, raw message, response body, stack or search term.
export class SearchErrorReport implements ErrorReport {
  readonly summary: string;
  readonly content: string;

  constructor(error: Error, type: string) {
    const choice = searchTypeChoices.find((item: BrowseChoice) => item.value === type);
    this.summary = readFailureText(new ReadFailure(error), 'search_error_unknown');
    this.content = text('search_error_report', text(choice?.caption ?? 'search_type_all'), this.summary);
  }
}
