/** Maps a lean Mongo document to an API object: `_id` -> `id`, drops the version key. Shallow by design. */
export function dto<T extends Record<string, any>>(doc: T): Omit<T, '_id' | '__v'> & { id: string } {
  const { _id, __v, ...rest } = doc as Record<string, any>;
  return { id: String(_id), ...rest } as any;
}
