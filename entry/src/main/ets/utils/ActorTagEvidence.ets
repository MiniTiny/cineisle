import { ActorProfile, ActorTag } from './Experience';
import { MediaItem } from '../model/Models';
import { text } from './Strings';

export function actorTagTitle(tag: ActorTag): string {
  return tag.theme ? text('theme_' + tag.title) : tag.title;
}

export function actorTagEvidence(actor: ActorProfile, tag: ActorTag): string {
  return text(tag.theme ? 'actor_theme_evidence' : 'actor_genre_evidence', tag.works.length, actor.works.length) +
    '\n\n' + tag.works.map((work: MediaItem) => work.Name).join('\n');
}
