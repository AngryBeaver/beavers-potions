// Older recipes in the world (the same file in beavers-looting, beavers-potions, beavers-artificers-crafting).
// A recipe of the world with the name of a compendium recipe replaces it (Beaver's Crafting 5.1), also for players who
// can't see it. After an update of the module the recipes imported before are older copies: the active Gamemaster
// is asked on every login whether to delete them, until they answer (delete or keep) for this version of the module.

const CRAFTING = "beavers-crafting";
const SETTING = "recipesCheckedFor";

const isRecipe = (data) => foundry.utils.getProperty(data, `flags.${CRAFTING}.subtype`) === "Recipe";
const recipeOf = (data) => foundry.utils.getProperty(data, `flags.${CRAFTING}.recipe`) ?? {};
const sourceOf = (item) => item._stats?.compendiumSource ?? item.flags?.core?.sourceId ?? "";
/** Compendium.<package>.<pack>.Item.<id> (sourceId of Foundry 11: without "Item") -> <package>.<pack>.<id> */
const sourceKey = (source) => {
  const parts = source.split(".");
  return `${parts[1]}.${parts[2]}.${parts.at(-1)}`;
};

/**
 * module: the module id; prefix: of its lang strings (prefix.outdated.*).
 * Call it at init: registers the setting, asks at ready.
 */
export function checkOutdatedRecipes(module, prefix) {
  Hooks.once("init", () => {
    game.settings.register(module, SETTING, { scope: "world", config: false, type: String, default: "" });
  });
  Hooks.once("ready", () => {
    if (!game.users.activeGM?.isSelf) return;
    ask(module, prefix).catch((e) => console.error(`${module} | older recipes:`, e));
  });
}

/**
 * the recipes of the module's compendiums (those of this world's system), by name and by source (pack and id). Right after the login
 * the index of a compendium has no flags: indexed here with the recipe flag (small packs, once).
 */
async function packRecipes(module) {
  const byName = new Map();
  const bySource = new Map();
  for (const pack of game.packs) {
    if (pack.metadata.packageName !== module || pack.documentName !== "Item") continue;
    const index = await pack.getIndex({ fields: [`flags.${CRAFTING}.subtype`] });
    const ids = index.filter(isRecipe).map((entry) => entry._id);
    if (!ids.length) continue;
    for (const doc of await pack.getDocuments({ _id__in: ids })) {
      byName.set(doc.name, doc);
      bySource.set(`${pack.collection}.${doc.id}`, doc);
    }
  }
  return { byName, bySource };
}

/** the items that are older copies: imported from these compendiums (or of the same name) and not the same recipe */
function olderCopies(items, module, recipes) {
  const out = [];
  for (const item of items) {
    if (!isRecipe(item)) continue;
    const source = sourceOf(item);
    const fromModule = source.startsWith(`Compendium.${module}.`);
    // imported from another compendium (another module): not ours
    if (!fromModule && source.startsWith("Compendium.")) continue;
    const original = fromModule ? recipes.bySource.get(sourceKey(source)) : recipes.byName.get(item.name);
    if (!original) continue; // no longer in the compendium: not ours to judge
    if (!foundry.utils.objectsEqual(recipeOf(item), recipeOf(original))) out.push(item);
  }
  return out;
}

async function ask(module, prefix) {
  const version = game.modules.get(module).version;
  if (game.settings.get(module, SETTING) === version) return;
  const done = () => game.settings.set(module, SETTING, version);
  const recipes = await packRecipes(module);
  const world = olderCopies(game.items, module, recipes);
  if (!world.length) return done();
  const onActors = (olderCopies(game.actors.contents.flatMap((a) => [...a.items]), module, recipes)).length;

  const t = (key, data) => game.i18n.format(`${prefix}.outdated.${key}`, data ?? {});
  const escape = foundry.utils.escapeHTML;
  const title = game.modules.get(module).title;
  const list = world
    .map((i) => `<li>${escape(i.name)}${i.folder ? ` <span class="hint">(${escape(i.folder.name)})</span>` : ""}</li>`)
    .join("");
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: t("title", { module: title }) },
    position: { width: 480 },
    content: `<p>${t(world.length === 1 ? "introOne" : "intro", { count: world.length, module: title, version })}</p><ul style="max-height: 40vh; overflow-y: auto; margin: 0.5em 0;">${list}</ul>`
      + (onActors ? `<p>${t(onActors === 1 ? "actorsOne" : "actors", { count: onActors })}</p>` : ""),
    buttons: [
      { action: "delete", label: t(world.length === 1 ? "deleteOne" : "delete"), icon: "fas fa-trash", default: true },
      { action: "keep", label: t(world.length === 1 ? "keepOne" : "keep"), icon: "fas fa-check" },
    ],
    rejectClose: false,
  });
  // closed without an answer: asked again at the next login
  if (answer === "delete") {
    await Item.deleteDocuments(world.map((i) => i.id));
    ui.notifications.info(t(world.length === 1 ? "deletedOne" : "deleted", { count: world.length }));
  }
  if (answer === "delete" || answer === "keep") await done();
}
