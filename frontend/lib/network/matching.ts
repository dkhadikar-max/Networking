interface Profile {
  interests?: string[];
  skills?: string[];
}

export function sharedInterests(a: Profile, b: Profile): string[] {
  const aSet = new Set([...(a.interests ?? []), ...(a.skills ?? [])]);
  return [...(b.interests ?? []), ...(b.skills ?? [])].filter(t => aSet.has(t));
}
