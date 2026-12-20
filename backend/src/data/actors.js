export const ACTORS = [
  {
    actorId: 'volunteer-rohan',
    name: 'Rohan',
    label: 'Rohan [Verified, Cap 50]',
    role: 'Volunteer',
    verified: true,
    maxCarryCapacity: 50,
    hubZone: 'North Delhi',
  },
  {
    actorId: 'volunteer-meera',
    name: 'Meera',
    label: 'Meera [Verified, Cap 30]',
    role: 'Volunteer',
    verified: true,
    maxCarryCapacity: 30,
    hubZone: 'Central & South Delhi',
  },
  {
    actorId: 'guest-unverified',
    name: 'Guest',
    label: 'Guest [Unverified]',
    role: 'Guest',
    verified: false,
    maxCarryCapacity: 0,
    hubZone: 'Unassigned',
  },
  {
    actorId: 'coordinator-ananya',
    name: 'Ananya',
    label: 'Ananya [Coordinator]',
    role: 'Coordinator',
    verified: true,
    maxCarryCapacity: 100,
    hubZone: 'Command Center',
  },
];

const ACTOR_ALIASES = new Map([
  ['rohan', 'volunteer-rohan'],
  ['volunteer-rohan', 'volunteer-rohan'],
  ['meera', 'volunteer-meera'],
  ['volunteer-meera', 'volunteer-meera'],
  ['guest', 'guest-unverified'],
  ['guest-unverified', 'guest-unverified'],
  ['unverified', 'guest-unverified'],
  ['ananya', 'coordinator-ananya'],
  ['coordinator-ananya', 'coordinator-ananya'],
  ['coordinator', 'coordinator-ananya'],
]);

export function resolveActor(actorIdOrAlias) {
  if (!actorIdOrAlias) {
    return ACTORS[0];
  }
  const normalized = String(actorIdOrAlias).trim().toLowerCase();
  const canonicalId = ACTOR_ALIASES.get(normalized);
  const found = ACTORS.find((a) => a.actorId === canonicalId || a.actorId.toLowerCase() === normalized);
  if (found) {
    return found;
  }
  // Unknown actors default to unverified guest so Cedar denies mutating actions cleanly.
  return {
    actorId: String(actorIdOrAlias).trim(),
    name: String(actorIdOrAlias).trim(),
    label: `${String(actorIdOrAlias).trim()} [Unverified]`,
    role: 'Guest',
    verified: false,
    maxCarryCapacity: 0,
    hubZone: 'Unknown',
  };
}
