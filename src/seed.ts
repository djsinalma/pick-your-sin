// Initial PICK YOUR SIN content and default settings. Loaded into the Content database once, on first start.
// After that, everything is managed in the admin dashboard (/admin).
//
// Content kinds:
//   pack      a booster pack (text = display name). data: { key, blurb, color }
//             The key is fixed (questions point to it), name, blurb and color can be edited.
//   question  a "would you rather" pair (text = option A). data: { pack, b }  (b = option B)
import { QUESTIONS } from "./questions";

export type Kind = "pack" | "question";
export const KINDS: Kind[] = ["pack", "question"];

export interface Settings {
  sips: { minority: number; lone: number; split: number; chicken: number }; // smaller side drinks, alone on a side (3+ players), 50/50 split = everyone, no pick in time
  timers: { pickSeconds: number; revealSeconds: number }; // pick = time to choose, reveal = how long the result stays up
  game: { minPlayers: number; maxPlayers: number; questions: number; botPace: number }; // botPace: % of the bots' normal thinking time
}

export const DEFAULT_SETTINGS: Settings = {
  sips: { minority: 1, lone: 2, split: 1, chicken: 1 },
  timers: { pickSeconds: 25, revealSeconds: 12 },
  game: { minPlayers: 2, maxPlayers: 12, questions: 12, botPace: 100 },
};

export interface SeedPack { key: string; name: string; blurb: string; color: string }

export const SEED_PACKS: SeedPack[] = [
  { key: "dirtyminds", name: "Dirty Minds", blurb: "Spicy and full of double meanings", color: "#fc048c" },
  { key: "partyanimals", name: "Party Animals", blurb: "Wild party situations", color: "#ff7a2f" },
  { key: "lovelust", name: "Love & Lust", blurb: "Dating, relationships and temptation", color: "#b46bff" },
  { key: "purechaos", name: "Pure Chaos", blurb: "Absurd and completely unhinged", color: "#c6ff3d" },
  { key: "friendship", name: "Friendship Test", blurb: "Choices that put friendships on trial", color: "#00e0ff" },
];

export function seedItems(): { kind: Kind; text: string; data: unknown }[] {
  return [
    ...SEED_PACKS.map((p) => ({ kind: "pack" as Kind, text: p.name, data: { key: p.key, blurb: p.blurb, color: p.color } })),
    ...Object.entries(QUESTIONS).flatMap(([pack, list]) => list.map(([a, b]) => ({ kind: "question" as Kind, text: a, data: { pack, b } }))),
  ];
}
