import { readFile } from 'node:fs/promises';
import type { SampleProduct } from './sample-products.ts';

/**
 * The areas of the category Bioscience, in the order in which a buyer sees them. The products of an area are in
 * bioscience/(its id).json, and the text of each digital product is in bioscience/files/(its id).txt.
 */
export const bioscienceAreas = [
  { id: 'labware', name: 'Labware and teaching', description: 'Beakers, bottles, tubes, filters, school kits and models' },
  { id: 'lab-files', name: 'Lab guides and templates', description: 'Text files to read or to fill in' },
];

/** What a buyer reads for each code that a product has under "warnings". */
export const warningTexts: Record<string, string> = {
  // Limits on use
  USE: 'For research and teaching only. Never use it to find or treat an illness.',
  LAB: 'For the laboratory only. Do not eat or drink it, and do not put it on your skin.',
  RESULT: 'It gives a first result only. Do not decide with it whether something is safe to eat or drink.',
  PROTECT: 'It protects only when it fits and is used the right way. Learn that from a trained person first.',
  'FIRST AID': 'For small injuries only. With anything serious, call the emergency number first.',
  // Substances
  FIRE: 'Catches fire easily. Keep it away from heat and flames, and use it in fresh air.',
  BURNS: 'Burns skin and eyes. Wear gloves and safety goggles.',
  IRRITATES: 'Irritates skin and eyes. Wear gloves and safety glasses.',
  HARMFUL: 'Harmful when swallowed or breathed in. Wear gloves, and use it in a fume hood.',
  DUST: 'Its dust is bad for your lungs. Wear a dust mask, and keep the pack closed.',
  ALLERGY: 'Can cause an allergy. Wear gloves, and stop when your skin or your breathing reacts.',
  LATEX: 'Contains latex. Do not use it when you are allergic to latex.',
  WASTE: 'Harms life in water. Never pour it down the drain: bring it to a chemical waste point.',
  ALIVE: 'Contains living cells or microbes. Wear gloves, and disinfect everything before you throw it away.',
  ANIMAL: 'Made from animal blood. Wear gloves, and wash your hands after use.',
  // Things
  SHARP: 'Very sharp. Keep your fingers away from it, and throw it away in a sharps container.',
  HOT: 'Gets very hot. Let it cool before you touch it.',
  COLD: 'So cold that it burns skin. Wear thick, dry gloves.',
  STEAM: 'Works with hot steam under pressure. Open it only when the pressure is gone.',
  TURNS: 'Has parts that turn fast. Close the lid, and wait until they stand still.',
  VOLTAGE: 'Works with high voltage. Switch it off and pull the plug before you open it.',
  UV: 'Its UV light harms eyes and skin. Wear UV goggles, and never look into the light.',
  FLAME: 'Works with a flame or a gas that burns. Use it in fresh air, and never leave it alone.',
  CHILD: 'Dangerous when swallowed. Keep it away from children.',
  GAS: 'Works with a gas that can push the air out of a room. Use it only in a well-aired room.',
  USED: 'Can hold living microbes after use. Wear gloves, and disinfect it before you throw it away.',
};

/** A product as it stands in the file of its area. */
export type BioscienceProduct = Omit<SampleProduct, 'warning' | 'area_id' | 'textFile'> & { warnings: string[] };

export async function readBioscienceProducts(): Promise<SampleProduct[]> {
  const areas = bioscienceAreas.map(async ({ id: area_id }) => {
    const file = await readFile(new URL(`./bioscience/${area_id}.json`, import.meta.url), 'utf8');
    return (JSON.parse(file) as BioscienceProduct[]).map(({ warnings, ...product }) => ({
      ...product,
      area_id,
      warning: warnings.map(warningInWords).join(' ') || null,
      textFile: product.type === 'digital' ? `bioscience/files/${product.id}.txt` : undefined,
    }));
  });
  return (await Promise.all(areas)).flat();
}

/** A shop that does not know a warning does not start: selling the product without it could hurt somebody. */
function warningInWords(code: string): string {
  const text = warningTexts[code];
  if (!text) throw new Error(`There is no warning with the code ${code}`);
  return text;
}
