// Helpers shared by the system adapters of tools/generate-packs.mjs.

export const NS = "beavers-potions";

/** a stable 16 character id from a seed */
export const id16 = (seed) => (seed.replace(/[^a-zA-Z0-9]/g, "") + "0000000000000000").slice(0, 16);
export const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const SECONDS = { rounds: 6, minutes: 60, hours: 3600, days: 86400 };
export const toSeconds = ([value, units]) => value * SECONDS[units];
/** seconds as [value, units] in the largest unit that fits: 21600 -> [6, "hours"] */
export const fromSeconds = (seconds) => {
  const [units, s] = Object.entries(SECONDS).reverse().find(([, s]) => seconds % s === 0) ?? ["rounds", 6];
  return [seconds / s, units];
};

/** token size (grid squares) of a creature size */
const GRID = { tiny: 0.5, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };

/**
 * The transformation of a potion in the systems without dnd5e's transformInto: an effect (buff) with the form's
 * stats; the runtime (src/lifecycle.js, flags["beavers-potions"].form) changes the token, gives the form's hit points
 * as temporary hit points and its attacks as items while the effect lasts.
 * @returns {{ transform, form, duration }} the rule, the form and the effect duration; null without a form
 */
export function transformOf(potion) {
  const transform = potion.rules.find(([r]) => r === "transform");
  if (!transform || !potion.form) return null;
  return { transform, form: potion.form, duration: fromSeconds(transform[3]) };
}

/**
 * The runtime flag of a form: attacks are the system's item data. img / size: false where the system sets the
 * token itself (pf1 sizes tokens by the actor's size, D35E shows system.shapechangeImg).
 */
export function formFlag(form, attacks, { size = true, img = true } = {}) {
  return {
    name: form.name,
    ...(img ? { img: form.img, ...(form.tint ? { tint: form.tint } : {}) } : {}),
    ...(size ? { size: GRID[form.size] ?? 1 } : {}),
    hp: form.hp,
    attacks,
  };
}

/** the description of the form for its effect */
export const formDescription = (potion) =>
  `${potion.description}<p><strong>${potion.form.name}:</strong> AC ${potion.form.ac}, ${potion.form.hp} hit points (temporary), speed ${Object.entries(potion.form.speed).map(([k, v]) => `${k} ${v} ft.`).join(", ")}${potion.form.blindsight ? `, blindsight ${potion.form.blindsight} ft.` : ""}; ${potion.form.attacks.map((a) => `${a.name} +${a.bonus} (${a.damage.map(([f, t]) => `${f} ${t}`).join(" + ")})`).join(", ")}.</p>`;

/** the rules the runtime (src/) acts on, as flags of an effect: the same on every system */
export function runtimeEffectFlags(rules) {
  const f = {};
  for (const [rule, a, b] of rules) {
    switch (rule) {
      case "grants":
        if (a === "disadvantage") f.grantsDisadvantage = b?.sight ? "sight" : true;
        if (a === "advantage") f.grantsAdvantage = true;
        if (a === "critical") f.grantsCritical = true;
        break;
      case "attackAdvantage": f.attackAdvantage = true; break;
      case "distortion": f.distortion = a; break;
      case "turnStart": f.turnStart = a; break;
      case "aura": f.aura = a; break;
      case "light": f.light = a; break;
      case "exhaustionAtEnd": f.onEnd = { ...(f.onEnd ?? {}), exhaustion: a }; break;
      case "endOn": f.endOn = a; break;
      case "protectionFromDeath": f.protectionFromDeath = true; break;
      case "reflectDamage": f.reflectDamage = true; break;
      case "invulnerable": f.invulnerable = true; break;
    }
  }
  return f;
}

/** the rules the runtime acts on when the potion is drunk: item flag "use" */
export function runtimeUseFlags(rules) {
  const u = {};
  for (const [rule, a] of rules) {
    switch (rule) {
      case "restoreSlots": u.restoreSlots = { ...(u.restoreSlots ?? {}), maxLevel: a }; break;
      case "exhaustion": u.restoreSlots = { ...(u.restoreSlots ?? {}), exhaustion: a }; break;
      case "restoration": u.restoration = a; break;
      case "cure": (u.cure ??= []).push(a); break;
      case "drain": u.drain = a; break;
      case "area": u.area = { radius: a }; break;
      case "onlyCreatureType": u.onlyType = a; break;
    }
  }
  return u;
}

/** rules the runtime handles alone, whatever the system: they need no translation */
export const RUNTIME_RULES = new Set(["light", "endOn", "aura", "turnStart", "area", "drain", "exhaustionAtEnd"]);

/* -------------------------------------------- */
/*  Recipes and tables                          */
/* -------------------------------------------- */

const KINDS = { Item: "item", AnyOf: "anyOf", RollTable: "table" };

/** a recipe line of Beaver's Crafting 5.0: the component (4.x) is kept in data, as the recipe sheet keeps it */
const ingredient = (c, qty) => ({
  kind: KINDS[c.type] ?? "item", ref: c.uuid, qty, name: c.name, img: c.img ?? "", data: { component: { ...c, quantity: qty } },
});

/** the recipe flags of Beaver's Crafting (5.0 shape; name and image are the item's) */
export function recipeFlags({ gp, skill, dc, inputs, result }, lookup, code) {
  const costs = inputs.map(([quantity, name], i) => ({ id: String(i + 1), options: [ingredient(lookup(name), quantity)] }));
  if (gp) costs.push({ id: "currency", options: [{ kind: "money", ref: "gp", qty: gp, name: "gp", img: "" }] });
  const recipe = {
    version: 5,
    kind: "recipe",
    folder: "Beaver's Potions",
    activation: [],
    requires: [],
    costs,
    results: [{ id: "1", options: [ingredient(lookup(result), 1)] }],
    checks: skill ? { steps: [{ hits: 1, options: [{ type: "SkillTest", data: { dc, skill } }] }], fails: 1, failsInARow: false } : undefined,
    consumeOnFail: true,
    code: code || undefined,
  };
  return { "beavers-crafting": { subtype: "Recipe", recipe: JSON.parse(JSON.stringify(recipe)) } };
}

/** a roll table document (core data, Foundry 13 and 14) */
export function tableDoc(_id, name, entries) {
  return {
    _id,
    _key: `!tables!${_id}`,
    name,
    img: "icons/tools/laboratory/vials-blue-pink.webp",
    description: `<p>A random ${name.toLowerCase().replace(" potions", "")} potion.</p>`,
    formula: `1d${entries.length}`,
    replacement: true,
    displayRoll: true,
    folder: null,
    sort: 0,
    ownership: { default: 0 },
    flags: {},
    results: entries.map((e, i) => {
      const rid = id16(`bptr${_id.slice(0, 8)}${String(i).padStart(2, "0")}`);
      return {
        _id: rid,
        _key: `!tables.results!${_id}.${rid}`,
        type: "document",
        name: e.name,
        img: e.img,
        description: "",
        documentUuid: e.uuid,
        weight: 1,
        range: [i + 1, i + 1],
        drawn: false,
        flags: {},
      };
    }),
  };
}

/** an active effect in the Foundry 14 data format (changes in system, duration in units) */
export function effectV14(itemId, potion, { name, img, description, duration, changes = [], statuses = [], flags = {}, system = {} }, index) {
  const _id = id16(`bpfx${potion.id.slice(0, 8)}${index}`);
  const [value, units] = duration ?? [null, null];
  return {
    _id,
    _key: `!items.effects!${itemId}.${_id}`,
    name: name ?? potion.effectName ?? potion.name,
    img: img ?? potion.img,
    type: "base",
    description: description ?? potion.description,
    system: {
      changes: changes.map(([key, type, value], i) => ({
        _id: id16(`${_id.slice(0, 12)}c${i}`),
        key,
        type,
        value,
        phase: "initial",
        priority: null,
      })),
      magical: true,
      ...system,
    },
    disabled: false,
    transfer: false,
    duration: value ? { value, units, expiry: "turnStart", expired: false } : { value: null, units: "seconds", expiry: null, expired: false },
    statuses,
    flags: Object.keys(flags).length ? { [NS]: flags } : {},
    tint: "#ffffff",
    showIcon: 1,
    origin: null,
    start: null,
    sort: 0,
  };
}

export const MUSHROOM_DESCRIPTION = "<p>A mushroom, an ingredient of Beaver's Potions.</p>";
export const ESSENCE_DESCRIPTION = "<p>The magic of a potion, distilled into a purple powder. Many potions need it.</p>";
export const RECIPE_DESCRIPTION = (skillLabel, dc) =>
  `<p>A recipe of Beaver's Potions, it needs the module Beaver's Crafting.</p>${skillLabel ? `<p>Brewing: ${skillLabel} check DC ${dc}.</p>` : ""}`;

/** the AnyOf macro of the mushrooms: the same on every system */
export const ANY_MUSHROOM_MACRO = `// beavers-crafting passes an item or a component of the actor
const doc = item?.system ? item : await item?.getEntity?.();
return doc?.flags?.["${NS}"]?.ingredient === "mushroom";`;

export const anyPotionMacro = (check) => `// beavers-crafting passes an item or a component of the actor
const doc = item?.system ? item : await item?.getEntity?.();
return doc?.flags?.["${NS}"]?.potion === true || (${check});`;
