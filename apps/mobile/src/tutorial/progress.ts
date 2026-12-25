import { LESSONS } from './lessons';

export function completedLessons(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return LESSONS.map(l => l.id).filter(id => value.includes(id));
}
