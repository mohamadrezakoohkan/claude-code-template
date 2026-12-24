// Checks every product in Bioscience against the rules in PRODUCT_RULES.md, without a shop: only the files in
// database/bioscience/. Each rule is then broken on purpose, to prove that the check finds it.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { mostProductsInAnswer } from '../backend/catalog/products.ts';
import { bioscienceAreas, type BioscienceProduct, readBioscienceProducts, warningTexts } from '../database/bioscience-products.ts';
import { generalProducts } from '../database/sample-products.ts';
import { groupsPerArea } from './bioscience-groups.ts';

type ProductType = BioscienceProduct['type'];

/** Everything there is to check: the products of each area, and the texts of the digital ones by the name of their file. */
type Catalog = { products: Record<string, BioscienceProduct[]>; files: Record<string, string> };

const folder = new URL('../database/bioscience/', import.meta.url);

async function readCatalog(): Promise<Catalog> {
  const readEach = async <Content>(names: string[], read: (name: string) => Promise<Content>) =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, await read(name)] as const)));
  const areaIds = bioscienceAreas.map(({ id }) => id);
  return {
    products: await readEach(areaIds, async (id) => JSON.parse(await readFile(new URL(`${id}.json`, folder), 'utf8'))),
    files: await readEach(await readdir(new URL('files/', folder)), (name) => readFile(new URL(`files/${name}`, folder), 'utf8')),
  };
}

/** Every area that is not here holds physical products. */
const typesOfAreas: Record<string, ProductType> = { 'lab-services': 'service', 'lab-files': 'digital' };

/** The names of the facts, in their order. Those with true must be there. */
const factNames: Record<ProductType, Record<string, boolean>> = {
  physical: { Group: true, 'Also called': false, Contents: true, Material: true, Size: false, Weight: true, 'Keep at': false, 'Also needed': false },
  digital: { Group: true, 'Also called': false, Format: true, Length: true, Language: true },
  service: { Group: true, 'Also called': false, Duration: true, People: true, Bring: true, 'You leave with': true },
};

/** How each description ends, with the place that belongs to it. */
const endings: Record<ProductType, Record<string, string | null>> = {
  physical: { ' A physical product: you collect it at a pickup point.': null },
  digital: { ' A digital product: a plain text file (.txt) in English that you receive after paying.': null },
  service: {
    ' A service: you choose a time and come to our laboratory.': 'Laboratory, 14 Main Street, ground floor',
    ' A service: you choose a time and come to our workshop.': 'Workshop, 14 Main Street, back entrance',
    ' A service: you choose a time and come to our training room.': 'Training room, 8 Main Street, second floor',
    ' A service: you choose a time and come to our meeting room.': 'Meeting room, 21 Main Street, first floor',
  },
};

const placesToKeep = ['2 to 8 °C, in a fridge', '-20 °C, in a freezer', 'Below 25 °C, away from heat', 'In a dry, dark place'];

// Some of these became common words. "Waters" is a brand too, but texts about water need the word.
const brands =
  'avantor vwr thermo fisher merck sigma eppendorf corning falcon gibco invitrogen parafilm trizol taqman sybr coomassie kimwipes ' +
  'whatman nalgene pyrex duran teflon matrigel gelred masterflex sartorius simoa piggybac bdh fisherbrand oxoid difco tween tyvek ' +
  'plexiglas plexiglass velcro dremel luminex illumina nanodrop qubit pierce cytiva hyclone accutase vortex-genie bunsen-style lexan ' +
  'kevlar nomex styrofoam sharpie post-it ziploc jeol zeiss leica olympus nikon agilent bio-rad biorad promega qiagen lonza';

/** Claims that nobody can check, and expert words that a buyer from outside a laboratory does not know. */
const wordsToAvoid = [
  'best', 'premium', 'professional', 'high quality', 'high-quality', 'ultra', 'safe', 'non-toxic', 'guaranteed', 'certified',
  'validated', 'medical grade', 'food grade', 'pharmacy grade', 'eco-friendly', 'innovative', 'reliable', 'ideal', 'perfect',
  'wide range', 'healthy', 'in vitro', 'reagent', 'aliquot', 'analyte', 'substrate',
];

function hasWord(text: string, word: string): boolean {
  const literally = word.replace(/[^\w ]/g, '\\$&');
  return new RegExp(`(?<![\\w-])${literally}(?![\\w-])`, 'i').test(text);
}

/** Everything that is wrong, each as "(product or area): (what is wrong)". */
function problemsIn({ products, files }: Catalog): string[] {
  const problems: string[] = [];
  const all = Object.values(products).flat();
  const everywhere = [...generalProducts, ...all];

  for (const [areaId, inArea] of Object.entries(products)) {
    if (inArea.length > mostProductsInAnswer) problems.push(`${areaId}: ${inArea.length} products, more than one answer holds`);
    const groups = inArea.map(({ facts }) => facts.find(({ name }) => name === 'Group')?.value);
    for (const group of new Set([...(groupsPerArea[areaId] ?? []), ...groups])) {
      const count = groups.filter((one) => one === group).length;
      if (!groupsPerArea[areaId]?.includes(group!)) problems.push(`${areaId}: unknown group ${group}`);
      else if (count !== 1) problems.push(`${areaId}: ${count} products in the group ${group}`);
    }
    const type = typesOfAreas[areaId] ?? 'physical';
    for (const product of inArea) {
      const report = (isWrong: unknown, what: string) => void (isWrong && problems.push(`${product.id}: ${what}`));
      report(product.type !== type, `not a ${type} product, like the others in its area`);
      report(everywhere.filter(({ id }) => id === product.id).length > 1, 'its id is not unique');
      report(everywhere.filter(({ name }) => name.toLowerCase() === product.name.toLowerCase()).length > 1, 'its name is not unique');
      report(['proteins', 'dna-and-rna'].includes(areaId) && !product.warnings.includes('USE'), 'needs the warning USE');
      checkProduct(product, report);
      if (product.type === 'digital') checkFile(product, files[`${product.id}.txt`], report);
    }
  }

  const expected = all.filter(({ type }) => type === 'digital').map(({ id }) => `${id}.txt`);
  for (const name of Object.keys(files)) if (!expected.includes(name)) problems.push(`${name}: a file of no product`);
  return problems;
}

type Report = (isWrong: unknown, what: string) => void;

function checkProduct(product: BioscienceProduct, report: Report): void {
  const { id, name, description, type, price_euro_cents: price, stock, place, facts, warnings } = product;
  const known = ['id', 'name', 'description', 'type', 'price_euro_cents', 'stock', 'place', 'facts', 'warnings'];
  report(Object.keys(product).join() !== known.join(), `its fields must be ${known.join(', ')}`);

  report(!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length > 60, 'a wrong id');
  report(name.length > 45, 'its name is longer than 45 characters');
  const ending = Object.keys(endings[type]).find((ending) => description.endsWith(ending));
  const lead = description.slice(0, -(ending?.length ?? 0) || undefined);
  report(ending === undefined, 'its description does not end by saying how it is received');
  report(lead.length > 160 || !lead.endsWith('.'), 'its description is too long, or a sentence has no end');
  report(ending !== undefined && place !== endings[type][ending], 'a missing or wrong place');

  // Below €100 the cents are 00, 50 or 90. From €100 on it is in whole euros, and from €1000 on in tens.
  const hasWrongEnding = price < 100_00 ? ![0, 50, 90].includes(price % 100) : price % (price < 1000_00 ? 100 : 1000) !== 0;
  report(!Number.isInteger(price) || price < 290 || price > 39_000_00 || hasWrongEnding, 'a missing or wrong price');
  const isInStock = Number.isInteger(stock) && stock! >= 1 && stock! <= 120;
  report(type === 'physical' ? !isInStock : stock !== null, 'a wrong stock');

  checkFacts(product, report);
  const factsOf = (...names: string[]) => facts.filter((fact) => names.includes(fact.name)).map(({ value }) => value);
  if (type === 'physical') {
    const [, amount, unit] = /^(\d+(?:\.\d+)?) (g|kg)$/.exec(factsOf('Weight')[0] ?? '') ?? [];
    const kilograms = Number(amount) / (unit === 'g' ? 1000 : 1);
    report(!amount, 'its weight is not one number with g or kg');
    report(kilograms > 25, 'heavier than 25 kg: nobody can carry it from a pickup point');
    report(kilograms > 10 && stock! > 5, 'heavier than 10 kg, so its stock can be 5 at most');
    report(factsOf('Keep at').some((value) => !placesToKeep.includes(value)), 'an unknown place to keep it');
  }

  const suggestsMore = /software|dashboards|webinars|video|posters|courses/i.test(factsOf('Group')[0] ?? '');
  report(type === 'digital' && suggestsMore && !/\b(not|no)\b/.test(lead), 'a text that does not say what it is not');

  report(warnings.some((code) => !(code in warningTexts)), `an unknown warning: ${warnings}`);
  report(warnings.length > 2, 'more than two warnings');

  const ownWords = [name, lead, ...facts.filter((fact) => fact.name !== 'Group').map(({ value }) => value)].join(' ');
  const brand = brands.split(' ').find((brand) => hasWord(ownWords, brand));
  report(brand, `the brand ${brand}`);
  const word = wordsToAvoid.find((word) => hasWord(`${name} ${lead}`, word));
  report(word, `the word "${word}"`);
  report(/\b\d{2,7}-\d\d-\d\b|\b(ISO|EN|CAS|DIN) ?\d/.test(ownWords), 'a number of others, such as a CAS number');
  report(/[^\x20-\x7e°]/.test(`${name}${description}`), 'a special sign in its name or description');
}

function checkFacts({ type, name, facts }: BioscienceProduct, report: Report): void {
  const names = facts.map((fact) => fact.name);
  const allowed = Object.keys(factNames[type]);
  report(names.join() !== allowed.filter((one) => names.includes(one)).join(), `its facts are not ${allowed.join(', ')}, in this order`);
  for (const [one, isNeeded] of Object.entries(factNames[type])) report(isNeeded && !names.includes(one), `the fact ${one} is missing`);

  for (const { name: fact, value } of facts) {
    const limit = fact === 'Bring' ? 100 : 80;
    report(value === '' || value.length > limit || value.endsWith('.'), `${fact} is empty, longer than ${limit} characters, or ends with a full stop`);
    report(fact === 'Bring' && !value.startsWith('Your purchase code'), 'Bring does not start with the purchase code');
    report(!['Group', 'Also called'].includes(fact) && !/^[A-Z0-9-]/.test(value), `${fact} does not start with a capital`);
    report(/\d,\d{3}\b|[^\x20-\x7e°]/.test(value), `${fact} has a comma in a number, or a special sign`);
  }
  const otherNames = facts.find((fact) => fact.name === 'Also called')?.value.split(', ') ?? [];
  report(otherNames.length > 3 || otherNames.some((other) => hasWord(name, other)), 'Also called has more than three names, or one from its name');
}

function checkFile({ facts }: BioscienceProduct, text: string | undefined, report: Report): void {
  if (text === undefined) return report(true, 'its file is missing');
  // An agent gets the whole file in one answer.
  report(Buffer.byteLength(text) > 20_000, 'its file is too large');
  report(/[^\x20-\x7e\n°€]/.test(text), 'its file is not plain text');
  const lines = text.split('\n');
  report(lines.some((line) => line.length > 79), 'a line of its file is longer than 79 characters');
  report(lines[0] !== lines[0]!.toUpperCase() || lines[1] !== '', 'its file does not start with a title in capitals');
  report(!text.trimEnd().endsWith('\n\n\nTHE END'), 'its file does not end with THE END');
  const said = Number(/\d+/.exec(facts.find(({ name }) => name === 'Length')?.value ?? '')?.[0]);
  const words = text.trim().split(/\s+/).length;
  report(!(Math.abs(words - said) <= said / 10), `Length says ${said} words, and its file has ${words}`);
}

test('every product in Bioscience follows the rules', async () => {
  assert.deepEqual(problemsIn(await readCatalog()), []);
});

const beaker = ({ products }: Catalog) => products['labware']!.find(({ id }) => id === 'glass-beaker')!;
const checklist = ({ products }: Catalog) => products['lab-files']!.find(({ id }) => id === 'new-lab-checklist')!;
const stockList = ({ products }: Catalog) => products['lab-files']!.find(({ id }) => id === 'lab-stock-list-template')!;
const setFact = (product: BioscienceProduct, name: string, value: string) => void (product.facts.find((fact) => fact.name === name)!.value = value);
const dropFact = (product: BioscienceProduct, name: string) => void (product.facts = product.facts.filter((fact) => fact.name !== name));
/** Makes the beaker a product of an area of services, at this place. */
function makeService(catalog: Catalog, place: string | null): void {
  const facts = ['Group: Lab space rental', 'Duration: 1 hour', 'People: 1 person', 'Bring: Your purchase code', 'You leave with: Your own work'];
  const service: BioscienceProduct = {
    ...beaker(catalog),
    id: 'bench-rental',
    name: 'Lab bench rental, 1 hour',
    description: 'One hour at a bench. A service: you choose a time and come to our laboratory.',
    type: 'service',
    stock: null,
    place,
    facts: facts.map((fact) => ({ name: fact.split(': ')[0]!, value: fact.split(': ')[1]! })),
  };
  catalog.products['lab-services'] = [service];
}

/** What can go wrong, how, and what the check then says. */
const mistakes: Record<string, [(catalog: Catalog) => void, RegExp]> = {
  'a group has no product': [({ products }) => void products['labware']!.shift(), /^labware: 0 products in the group Beakers$/m],
  'a group has two products': [(all) => setFact(beaker(all), 'Group', 'Bottles'), /^labware: 2 products in the group Bottles$/m],
  'nobody knows the group': [(all) => setFact(beaker(all), 'Group', 'Glass'), /^labware: unknown group Glass$/m],
  'the price is missing': [(all) => Reflect.deleteProperty(beaker(all), 'price_euro_cents'), /^glass-beaker: a missing or wrong price$/m],
  'the price is 0': [(all) => void (beaker(all).price_euro_cents = 0), /^glass-beaker: a missing or wrong price$/m],
  'the stock is missing': [(all) => void (beaker(all).stock = null), /^glass-beaker: a wrong stock$/m],
  'the fact Group is missing': [(all) => dropFact(beaker(all), 'Group'), /^glass-beaker: the fact Group is missing$/m],
  'the fact Material is missing': [(all) => dropFact(beaker(all), 'Material'), /^glass-beaker: the fact Material is missing$/m],
  'the fact Weight is missing': [(all) => dropFact(beaker(all), 'Weight'), /^glass-beaker: the fact Weight is missing$/m],
  'a fact has another name': [(all) => void (beaker(all).facts[3]!.name = 'Dimensions'), /^glass-beaker: its facts are not Group, /m],
  'the facts are in another order': [(all) => void beaker(all).facts.reverse(), /^glass-beaker: its facts are not Group, /m],
  'the place of a service is missing': [(all) => makeService(all, null), /^bench-rental: a missing or wrong place$/m],
  'the place of a service is another one': [(all) => makeService(all, 'Workshop, 14 Main Street, back entrance'), /^bench-rental: a missing or wrong place$/m],
  'a buyer does not hear to bring the code': [
    (all) => {
      makeService(all, 'Laboratory, 14 Main Street, ground floor');
      setFact(all.products['lab-services']![0]!, 'Bring', 'Nothing');
    },
    /^bench-rental: Bring does not start with the purchase code$/m,
  ],
  'a thing has a place': [(all) => void (beaker(all).place = 'Laboratory, 14 Main Street, ground floor'), /^glass-beaker: a missing or wrong place$/m],
  'the file is missing': [({ files }) => Reflect.deleteProperty(files, 'new-lab-checklist.txt'), /^new-lab-checklist: its file is missing$/m],
  'a file belongs to no product': [({ files }) => void (files['notes.txt'] = 'NOTES'), /^notes\.txt: a file of no product$/m],
  'the file is too large': [({ files }) => void (files['new-lab-checklist.txt'] += 'word '.repeat(5000)), /^new-lab-checklist: its file is too large$/m],
  'the file is a picture': [({ files }) => void (files['new-lab-checklist.txt'] += Buffer.from([0x89, 0x50, 0x00]).toString()), /^new-lab-checklist: its file is not plain text$/m],
  'the file has another length than it says': [(all) => setFact(checklist(all), 'Length', 'About 900 words'), /^new-lab-checklist: Length says 900 words, /m],
  'a text does not say that it is no program': [
    (all) => void (stockList(all).description = stockList(all).description.replace(', not a program', '')),
    /^lab-stock-list-template: a text that does not say what it is not$/m,
  ],
  'it weighs more than 25 kg': [(all) => setFact(beaker(all), 'Weight', '25.5 kg'), /^glass-beaker: heavier than 25 kg/m],
  'its weight is no number': [(all) => setFact(beaker(all), 'Weight', 'Light'), /^glass-beaker: its weight is not one number/m],
  'it has the name of a brand': [(all) => void (beaker(all).name = 'Pyrex beaker, 250 ml'), /^glass-beaker: the brand pyrex$/m],
  'a fact has the name of a brand': [(all) => setFact(beaker(all), 'Material', 'Glass, Teflon'), /^glass-beaker: the brand teflon$/m],
  'it makes a claim': [(all) => void (beaker(all).name = 'Premium beaker, 250 ml'), /^glass-beaker: the word "premium"$/m],
  'an area has more than 60 products': [
    ({ products }) => products['labware']!.push(...Array.from({ length: 17 }, () => products['labware']![0]!)),
    /^labware: 61 products, more than one answer holds$/m,
  ],
  'nobody knows the warning': [(all) => beaker(all).warnings.push('HOTT'), /^glass-beaker: an unknown warning: HOTT$/m],
  'it has three warnings': [(all) => beaker(all).warnings.push('HOT', 'SHARP', 'CHILD'), /^glass-beaker: more than two warnings$/m],
  'two products have the same id': [(all) => void (beaker(all).id = 'glass-funnel'), /^glass-funnel: its id is not unique$/m],
  'it has the name of a general product': [(all) => void (beaker(all).name = 'mug'), /^glass-beaker: its name is not unique$/m],
  'a file is among the things': [(all) => void (beaker(all).type = 'digital'), /^glass-beaker: not a physical product/m],
  'the description does not say how it is received': [(all) => void (beaker(all).description = 'A glass.'), /^glass-beaker: its description does not end/m],
};

for (const [mistake, [make, problem]] of Object.entries(mistakes)) {
  test(`the check finds it when ${mistake}`, async () => {
    const catalog = await readCatalog();
    make(catalog);
    assert.match(problemsIn(catalog).join('\n'), problem);
  });
}

test('a service that follows the rules passes, although there is none yet', async () => {
  const catalog = await readCatalog();
  makeService(catalog, 'Laboratory, 14 Main Street, ground floor');
  assert.deepEqual(problemsIn(catalog).filter((problem) => problem.startsWith('bench-rental')), []);
});

test('the shop turns the codes into texts, and does not start with one that it does not know', async (t) => {
  const products = await readBioscienceProducts();
  const warningOf = (productId: string) => products.find(({ id }) => id === productId)!.warning;
  assert.equal(warningOf('porcelain-crucible-with-lid'), 'Gets very hot. Let it cool before you touch it.');
  assert.equal(warningOf('glass-beaker'), null);

  const { HOT } = warningTexts;
  delete warningTexts.HOT;
  t.after(() => (warningTexts.HOT = HOT!));
  await assert.rejects(readBioscienceProducts(), /no warning with the code HOT/);
});
