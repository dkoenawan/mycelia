// A fictional vault for the reader tests: 34 notes in four branches, plus the
// 20 questions the ranking is judged on. Nothing here is real vault content.
import { SECTIONS } from "../know/fixtures.ts";

export interface N {
  name: string;
  dir: string;
  desc: string;
  scope: string;
  aliases?: string[];
  related?: string[];
  body: string;
}

export function render(n: N): string {
  const fm = ["---", `name: ${n.name}`, `description: ${n.desc}`, "type: resource", "created: 2026-09-01", "updated: 2026-09-01", `scope: ${n.scope}`];
  if (n.related) fm.push(`related: [${n.related.join(", ")}]`);
  if (n.aliases) fm.push(`aliases: [${n.aliases.join(", ")}]`);
  fm.push("---", "");
  const secs = SECTIONS.map((s, i) => `## ${s}\n\n${i === 0 ? n.body : `Notes on ${s.toLowerCase()} for ${n.name}.`}\n`).join("\n");
  return `${fm.join("\n")}\n${secs}`;
}

export function hubText(name: string, desc: string): string {
  return `---\nname: ${name}\ndescription: ${desc}\ntype: hub\ncreated: 2026-09-01\nupdated: 2026-09-01\nscope: ${desc}\n---\n\n## Scope\n\n${desc}\n\n## Children\n\n<!-- know:children:start -->\n<!-- know:children:end -->\n\n## Known gaps\n\nNone.\n`;
}

const n = (dir: string, name: string, desc: string, scope: string, body: string, extra: Partial<N> = {}): N => ({ name, dir, desc, scope, body, ...extra });

export const HUBS: Record<string, string> = {
  "baking": "Making bread, pastry and doughs at home.",
  "baking/bread": "Yeasted and sourdough loaves.",
  "brewing": "Brewing beer, cider and kombucha.",
  "gardening": "Growing vegetables, herbs and fruit.",
  "astronomy": "Observing the night sky with simple gear.",
};

export const NOTES: N[] = [
  n("baking/bread", "sourdough-starter", "A live flour and water culture that leavens bread, and how to keep it healthy.", "Covers keeping a starter. Leaves out shaping loaves (see loaf-shaping).", "A starter is wild yeast and bacteria in flour and water. Feed it daily at room temperature or weekly in the fridge.", { aliases: ["levain"] }),
  n("baking/bread", "loaf-shaping", "How to shape a boule or batard so it holds its rise.", "Covers shaping and proofing baskets. Leaves out starter care (see sourdough-starter).", "Pre-shape the dough, rest it, then fold and roll to build surface tension before the final proof."),
  n("baking/bread", "bread-scoring", "Cutting the crust before baking so the loaf expands where you want.", "Covers scoring patterns and blades. Leaves out oven setup (see oven-steam).", "Use a razor blade held at a shallow angle; a confident single slash makes an ear."),
  n("baking/bread", "oven-steam", "Adding steam to a home oven for a glossy crust and better oven spring.", "Covers steam methods. Leaves out scoring (see bread-scoring).", "Preheat a dutch oven or add a tray of boiling water; steam keeps the surface soft so the loaf expands."),
  n("baking", "pastry-lamination", "Folding butter into dough to make flaky layers for croissants.", "Covers lamination folds. Leaves out bread doughs (see baking/bread).", "Enclose a butter block, roll and fold in thirds, chilling between turns to keep the butter solid."),
  n("baking", "pie-crust", "A short, tender crust from cold butter and minimal water.", "Covers shortcrust for pies and tarts. Leaves out laminated doughs (see pastry-lamination).", "Cut cold butter into flour until pea sized, add iced water sparingly, rest before rolling."),
  n("baking", "cake-creaming-method", "Beating butter and sugar to trap air for a light sponge cake.", "Covers the creaming method. Leaves out pastry (see pie-crust).", "Cream softened butter with sugar until pale, then add eggs slowly so the emulsion does not split."),
  n("baking", "baking-conversions", "Converting between cups, grams and oven temperatures when baking.", "Covers unit conversion tables. Leaves out recipes.", "Weigh flour in grams; a cup of flour is about 120 grams. Fan ovens run about 20 degrees cooler."),
  n("brewing", "wort-boiling", "Boiling malt extract with hops to add bitterness and sterilise the wort.", "Covers the boil. Leaves out fermentation (see yeast-pitching).", "A sixty minute boil with bittering hops extracts alpha acids; late additions add aroma."),
  n("brewing", "yeast-pitching", "Adding enough healthy yeast to a cooled wort to start fermentation.", "Covers pitch rate and temperature. Leaves out the boil (see wort-boiling).", "Cool the wort below twenty five degrees before pitching; underpitching causes slow, off flavoured fermentation."),
  n("brewing", "bottle-conditioning", "Carbonating beer in the bottle with a measured dose of priming sugar.", "Covers priming sugar and bottle care. Leaves out kegging.", "Dissolve priming sugar, mix gently into the beer, bottle and rest warm for two weeks."),
  n("brewing", "kombucha-first-ferment", "Fermenting sweet tea with a scoby to make kombucha.", "Covers the first ferment. Leaves out flavouring.", "Brew sweet tea, cool it, add the scoby and starter tea, and cover with cloth for a week or more."),
  n("brewing", "cider-making", "Pressing apples and fermenting the juice into dry cider.", "Covers pressing and fermenting apples. Leaves out beer (see wort-boiling).", "Crush and press apples, add yeast to the juice, and rack off the lees after fermentation slows."),
  n("brewing", "sanitising-equipment", "Cleaning and sanitising brewing gear to prevent infection.", "Covers sanitiser use. Leaves out recipes.", "Rinse, then soak in no rinse sanitiser for two minutes; infected batches taste sour or medicinal."),
  n("gardening", "composting", "Turning kitchen scraps and leaves into compost for the garden.", "Covers hot and cold compost heaps. Leaves out worm bins (see worm-farming).", "Balance green nitrogen scraps with brown carbon leaves, keep damp, and turn the heap monthly."),
  n("gardening", "worm-farming", "Keeping composting worms in a bin to turn scraps into castings.", "Covers worm bins. Leaves out heaps (see composting).", "Use red wrigglers, bedding of shredded paper and avoid citrus and onion."),
  n("gardening", "tomato-growing", "Raising tomatoes from seed to harvest, including staking and pruning.", "Covers tomatoes only. Leaves out pests (see aphid-control).", "Start seeds indoors, plant deep, stake the plants, and pinch out side shoots on cordon types."),
  n("gardening", "aphid-control", "Getting rid of aphids on garden plants without harsh chemicals.", "Covers aphid pests. Leaves out soil care (see composting).", "Blast with water, encourage ladybirds, or spray soapy water on infested shoots."),
  n("gardening", "seed-saving", "Collecting and storing seed from your own plants for next season.", "Covers drying and storing seed. Leaves out sowing.", "Let fruit ripen fully, dry seeds on paper, and store in labelled envelopes in a cool dry place."),
  n("gardening", "crop-rotation", "Moving vegetable families between beds each year to avoid disease.", "Covers four bed rotation. Leaves out composting.", "Rotate brassicas, legumes, roots and alliums so soil pathogens do not build up."),
  n("gardening", "herb-drying", "Drying herbs such as basil and thyme for winter storage.", "Covers air and oven drying. Leaves out growing herbs.", "Hang small bunches in a warm airy spot out of sun until brittle, then crumble into jars."),
  n("gardening", "mulching", "Covering soil with organic mulch to hold moisture and suppress weeds.", "Covers mulch types. Leaves out composting.", "Spread five centimetres of bark or straw around plants, keeping it off the stems."),
  n("astronomy", "telescope-collimation", "Aligning the mirrors of a reflector telescope for sharp images.", "Covers collimating a Newtonian. Leaves out choosing a telescope.", "Use a collimation cap, adjust the secondary then the primary mirror screws until the donut is centred."),
  n("astronomy", "star-hopping", "Finding faint targets by hopping between bright stars with a finder chart.", "Covers star hopping. Leaves out go-to mounts.", "Start at a bright star, follow a chain of stars in the finder, and confirm with a low power eyepiece."),
  n("astronomy", "dark-adaptation", "Letting your eyes adapt to the dark so faint objects become visible.", "Covers night vision. Leaves out equipment.", "Use a red light and wait twenty minutes; any white light resets the adaptation."),
  n("astronomy", "moon-phases", "Why the Moon changes shape and when it is best to observe.", "Covers lunar phases. Leaves out eclipses.", "The phase depends on the angle between Sun, Earth and Moon; observe craters along the terminator near first quarter."),
  n("astronomy", "eyepiece-magnification", "Calculating magnification and field of view from telescope and eyepiece focal lengths.", "Covers magnification maths. Leaves out collimation.", "Magnification is the telescope focal length divided by the eyepiece focal length."),
  n("astronomy", "planetary-observing", "Seeing detail on Jupiter and Saturn at the eyepiece.", "Covers planetary targets. Leaves out deep sky objects.", "Wait for steady air, use high power, and look for cloud belts on Jupiter and the Cassini division in Saturn rings."),
  n("astronomy", "meteor-showers", "Planning to watch annual meteor showers such as the Perseids.", "Covers shower timing. Leaves out photography.", "Find a dark site after midnight, lie back with a clear view of the sky, and give it an hour."),
  n("astronomy", "astrophotography-basics", "Taking long exposure photos of stars with a tracking mount.", "Covers basic imaging. Leaves out visual observing.", "Polar align the mount, take many short exposures, and stack them to reduce noise."),
  n("", "kitchen-scale", "Choosing and calibrating a digital kitchen scale for accurate weights.", "Covers kitchen scales. Leaves out recipes.", "Pick a scale with one gram resolution, tare the bowl and check it against a known weight."),
  n("brewing", "hop-varieties", "Comparing hop varieties for bitterness and aroma in beer.", "Covers hop choice. Leaves out the boil (see wort-boiling).", "Cascade gives citrus aroma; high alpha varieties such as magnum are used for bittering."),
  n("gardening", "frost-protection", "Protecting tender plants from late frost with covers and timing.", "Covers frost cloth and timing. Leaves out greenhouses.", "Cover plants at dusk with fleece, remove in the morning, and delay planting until the last frost date."),
];

/** The 20 questions, in plain words, and the note that owns the answer. */
export const QUESTIONS: { q: string; want: string }[] = [
  { q: "how do I keep my sourdough culture alive", want: "sourdough-starter" },
  { q: "what is levain", want: "sourdough-starter" },
  { q: "shape a loaf so it holds its rise", want: "loaf-shaping" },
  { q: "cut the top of the loaf before baking", want: "bread-scoring" },
  { q: "get a shiny crust at home with steam", want: "oven-steam" },
  { q: "make flaky croissant layers with butter", want: "pastry-lamination" },
  { q: "grams in a cup of flour", want: "baking-conversions" },
  { q: "why boil wort with hops", want: "wort-boiling" },
  { q: "how much yeast to add and at what temperature", want: "yeast-pitching" },
  { q: "carbonate beer in bottles with sugar", want: "bottle-conditioning" },
  { q: "make kombucha with a scoby", want: "kombucha-first-ferment" },
  { q: "what to do with kitchen scraps and leaves", want: "composting" },
  { q: "keep red wrigglers in a bin", want: "worm-farming" },
  { q: "pinch side shoots and stake tomatoes", want: "tomato-growing" },
  { q: "kill aphids without chemicals", want: "aphid-control" },
  { q: "which vegetables go in which bed each year", want: "crop-rotation" },
  { q: "align the mirrors of my reflector", want: "telescope-collimation" },
  { q: "see faint objects after my eyes adjust to the dark", want: "dark-adaptation" },
  { q: "calculate magnification from focal length", want: "eyepiece-magnification" },
  { q: "watch the Perseids", want: "meteor-showers" },
];

/** Write the corpus into a temp vault's files map. */
export function corpusFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [dir, desc] of Object.entries(HUBS)) files[`30-resources/${dir}/${dir.split("/").pop()}.md`] = hubText(dir.split("/").pop() ?? dir, desc);
  for (const x of NOTES) files[`30-resources/${x.dir === "" ? "" : `${x.dir}/`}${x.name}.md`] = render(x);
  return files;
}
