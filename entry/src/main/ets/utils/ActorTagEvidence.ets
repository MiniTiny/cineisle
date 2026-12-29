import { ActorProfile, ActorTag } from './Experience';
import { MediaItem } from '../model/Models';
import { text } from './Strings';

// Look up only built-in keys. Library-defined genres keep their original display titles.
const tagResources: Map<string, string> = new Map([
  ['genre:crime', 'actor_tag_crime'],
  ['genre:mystery', 'actor_tag_mystery'],
  ['genre:thriller', 'actor_tag_thriller'],
  ['genre:comedy', 'actor_tag_comedy'],
  ['genre:action', 'actor_tag_action'],
  ['genre:romance', 'actor_tag_romance'],
  ['genre:scifi', 'actor_tag_scifi'],
  ['genre:fantasy', 'actor_tag_fantasy'],
  ['genre:family', 'actor_tag_family'],
  ['genre:horror', 'actor_tag_horror'],
  ['theme:investigation', 'theme_investigation'],
  ['theme:revenge', 'theme_revenge'],
  ['theme:time_travel', 'theme_time_travel'],
  ['theme:growth', 'theme_growth']
]);

export function actorTagTitle(tag: ActorTag): string {
  const resource = tagResources.get(tag.key);
  return resource ? text(resource) : tag.title;
}

export function actorTagEvidence(actor: ActorProfile, tag: ActorTag): string {
  return text(tag.theme ? 'actor_theme_evidence' : 'actor_genre_evidence', tag.works.length, actor.works.length) +
    '\n\n' + tag.works.map((work: MediaItem) => work.Name).join('\n');
}
