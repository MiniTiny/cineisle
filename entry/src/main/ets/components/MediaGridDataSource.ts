import type { MediaItem } from '../model/Models';

// Grid requests visible records through IDataSource instead of building every card.
export class MediaGridDataSource implements IDataSource {
  private items: MediaItem[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number { return this.items.length; }
  getData(index: number): MediaItem { return this.items[index]; }

  replace(items: MediaItem[]): void {
    this.items = items;
    for (const listener of [...this.listeners]) { listener.onDataReloaded(); }
  }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) { this.listeners.push(listener); }
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((current: DataChangeListener) => current !== listener);
  }
}
