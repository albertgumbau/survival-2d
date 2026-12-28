import { hashSeq, mulberry32 } from '../../util/random';

// Los planos de las casas. Medidas: X hacia la puerta, u hacia arriba desde el suelo de la casa.
// El cuerpo mide 70 de pie y ~50 a gatas, y salta 60. Reglas: un escalón de jugador son 46; de pie, techo a más de 80; a gatas, 52.
// Los suelos finos con sala encima y debajo son plataformas: se sube a través de ellos y con un toque de S se baja (inside.ts).
// Cada piso es una sola plataforma larga (de 130 px para arriba: sitio para caer, pelear y recular) con un único hueco, de unos 85, junto a una
// pared. Debajo del borde, por el lado del hueco, el suelo sube en un lomo (MOUND): desde arriba de él se llega al piso de un salto, y peleando es el sitio alto.
// Abajo se pelea: ni escalones ni nada suelto en medio, solo lomos por los que se anda, y en toda la planta baja se está de pie.
// Toda bifurcación es un salto o una caída, y toda casa se cruza de lado a lado por la planta baja (si no, cortaría el paso).

export type Pts = [number, number][];
export interface Lobe { x: number; h: number; r0: number; r1: number; lean: number }
/** Un hueco: de a a b, con el perfil de su suelo y de su techo (puntos de la puerta hacia atrás) */
export interface Room { a: number; b: number; f: Pts; c: Pts;
  out?: boolean;      // es una salida: su pared la pone el tubo que asoma
  cellar?: boolean;
  liso?: number }     // cuánto baila el techo (1 = lo normal)
export interface HousePlan {
  /** El cuerpo por fuera. El primero lleva la cara */
  lobes: Lobe[];
  half: number; bodyH: number;
  /** Dónde acaba el túnel de entrada, y el de atrás (con su techo) */
  mouth: number; back: { x: number; c: Pts };
  /** Morros que asoman por arriba, hacia el lado de la puerta */
  lofts: { from: number; x: number; f: Pts; c: Pts }[];
  rooms(): Room[];
  /** Chimeneas: [x, u] del techo del que salen, [x, u] hacia donde van, medio ancho del hueco. Se cabe por todas (CHIMNEY) */
  ducts: [number, number, number, number, number][];
}

const KINDS = ['choza', 'casa', 'torre', 'larga', 'casona', 'caseron'] as const;
export type HouseKind = (typeof KINDS)[number];
/** Lo que ocupa cada una a cada lado de su centro (px) */
export const KIND_HALF: Record<HouseKind, number> = { choza: 325, casa: 390, torre: 340, larga: 400, casona: 400, caseron: 590 };

/** Cuántas hay de cada una en la baraja: más de las grandes */
const DECK: HouseKind[] = ['caseron', 'caseron', 'caseron', 'casona', 'casona', 'larga', 'casa', 'torre', 'choza'];
/** Las que tocan en cada tramo del mundo, por orden: la que sale de la baraja y, si no cabe, las grandes (las pequeñas, solo si salen: si no, saldrían casi siempre ellas) */
export function kindsAt(seed: number, cell: number): HouseKind[] {
  const n = DECK.length, deck = (b: number) => {
    const d = [...DECK];
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(hashSeq(seed + 4177, b, i) * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
  };
  const b = Math.floor(cell / n), d = deck(b), at = cell - b * n;
  return [...new Set<HouseKind>([d[at], 'caseron', 'casona', 'larga', 'casa'])];
}

// ── Piezas que se repiten ──
const CHIMNEY = 18;                                                                      // el cuerpo mide 12, y la chimenea va algo torcida
const FLOOR = 88, UNDER = 79;                                                           // el primer piso: su cara de arriba y la de abajo (lo que tapa no da en la cabeza: es fino)
const MOUND = 38;                                                                       // de aquí al piso hay 50: se salta con margen
/** El agujero del techo de la planta baja */
const hole = (a: number, b: number): Room => ({ a, b, f: [[0, 60]], c: [[0, 120]] });
/** Un lomo: en x, h de alto sobre u, llano arriba y con las faldas tendidas */
const hump = (x: number, h = MOUND, top = 20, side = 60, u = 0): Pts => [[x + top + side, u], [x + top, u + h], [x - top, u + h], [x - top - side, u]];
/** Un bulto de los de andar por encima (los de un suelo, de la puerta hacia atrás y sin pisarse). En un piso, no más de 10: con más dejaría de ser fino */
const bump = (x: number, h: number, u = 0): Pts => hump(x, h, 8, 34, u);
const back = (from: number, x: number): { back: HousePlan['back']; crack: Room } => {
  const c: Pts = [[from, 86], [x - 49, 88]];
  return { back: { x, c }, crack: { a: x - 49, b: from, f: [[0, 0]], c, out: true } };
};
const PIT: Room = { a: -237, b: -175, f: [[0, -50]], c: [[0, 20]] };
/** El sótano: una sala larga de una pieza, y el agujero por el que se baja y se sube */
const CELLAR: Room[] = [
  { a: -262, b: 46, f: [[46, -92], [-62, -107], [-171, -107], [-212, -43]], c: [[46, -12], [-62, -13], [-170, -11], [-262, -11]], liso: 0.35, cellar: true },
  { ...PIT, cellar: true },
];

export function housePlan(kind: HouseKind, seed: number): HousePlan {
  const R = mulberry32(seed * 104729 + 7); for (let i = 0; i < 4; i++) R();
  const B = mulberry32(seed * 7331 + 3), at = (x: number) => x + (B() - 0.5) * 24;      // (los bultos, con su propio azar: por fuera la casa no cambia)
  const rr = (a: number, b: number) => a + (b - a) * R(), lean = (v: number) => rr(-v, v);
  // Unas chimeneas u otras, pero siempre alguna
  const some = (d: HousePlan['ducts'], min: number) => { while (d.length > min && R() < 0.45) d.splice(Math.floor(R() * d.length), 1); return d; };

  if (kind === 'choza') {
    // Una sola sala con un altillo sobre la entrada
    const mouth = 226 + rr(0, 34), { back: b, crack } = back(-84, -152 - rr(0, 26)), top = 206 + rr(0, 26);
    return { half: 150, bodyH: 120, mouth, back: b, lofts: [],
      lobes: [
        { x: 30 + lean(14), h: top, r0: rr(118, 138), r1: rr(66, 88), lean: lean(16) },
        { x: rr(-96, -70), h: rr(118, 160), r0: rr(48, 66), r1: rr(34, 46), lean: lean(6) },
      ],
      ducts: some([[-30, 150, -46 + lean(12), 300, CHIMNEY], [98, 150, 122 + lean(10), 300, CHIMNEY]], 1),
      rooms: () => [
        { a: -92, b: mouth + 15, f: [...bump(116, 8), ...hump(-10)], c: [[mouth - 55, 106], [162, 98], [144, UNDER], [10, UNDER], [2, 100], [-10, 110], [-60, 110], [-92, 96]] },
        { a: -78, b: 8, f: [[0, 60]], c: [[46, 172], [0, 174], [-78, 150]] },
        { a: 4, b: 146, f: [[0, FLOOR]], c: [[146, 144], [112, 168], [44, 174]], liso: 0.35 },
        crack,
      ] };
  }
  if (kind === 'casa') {
    // Dos pisos enteros y un balcón encima de la puerta
    const mouth = 288 + rr(0, 34), { back: b, crack } = back(-166, -238 - rr(0, 24)), F: Pts = [[190, 116], [150, FLOOR]], C: Pts = [[190, 178], [150, 168]];
    return { half: 200, bodyH: 176, mouth, back: b,
      lofts: [{ from: 130, x: 204, f: F, c: C }],
      lobes: [
        { x: rr(74, 104), h: rr(236, 262), r0: rr(92, 108), r1: rr(58, 74), lean: lean(10) },
        { x: -10, h: 192, r0: 150, r1: 100, lean: 0 },
        { x: rr(-120, -100), h: rr(214, 246), r0: rr(62, 78), r1: rr(44, 58), lean: lean(10) },
      ],
      ducts: some([[-112, 178, -128 + lean(14), 340, CHIMNEY], [48, 182, 34 + lean(16), 340, CHIMNEY], [112, 186, 134, 330, CHIMNEY]], 1),
      rooms: () => [
        { a: -172, b: mouth + 15, f: [...bump(at(174), 10), ...bump(at(66), 11), ...hump(-70)], c: [[mouth - 55, 106], [206, 98], [180, 94], [150, UNDER], [-134, UNDER], [-146, 100], [-172, 96]] },
        hole(-152, -56),
        { a: -150, b: 154, f: bump(at(50), 9, FLOOR), c: [[154, 186], [140, 192], [80, 198], [20, 178], [-60, 174], [-110, 188], [-150, 170]], liso: 0.35 },
        { a: 130, b: 253, f: F, c: C, out: true },
        crack,
      ] };
  }
  if (kind === 'torre') {
    // Estrecha y alta: tres pisos, uno encima de otro, y una ventana en lo alto
    const mouth = 196 + rr(0, 40), { back: b, crack } = back(-184, -252 - rr(0, 24)), F: Pts = [[72, 204], [28, 188]], C: Pts = [[72, 264], [28, 262]];
    return { half: 150, bodyH: 150, mouth, back: b,
      lofts: [{ from: 10, x: 84, f: F, c: C }],
      lobes: [
        { x: -54, h: rr(336, 378), r0: rr(112, 128), r1: rr(62, 76), lean: lean(12) },
        { x: rr(76, 96), h: rr(150, 176), r0: rr(52, 66), r1: rr(40, 50), lean: lean(6) },
        { x: rr(-160, -146), h: rr(120, 176), r0: rr(44, 56), r1: rr(32, 42), lean: lean(6) },
      ],
      ducts: some([[-60, 262, -72 + lean(16), 440, CHIMNEY], [-212, 56, -224 + lean(6), 250, CHIMNEY]], 1),
      rooms: () => [
        { a: -190, b: mouth + 15, f: [...hump(10), ...bump(-112, 10)], c: [[mouth - 55, 106], [112, 102], [88, 100], [78, UNDER], [-190, UNDER]] },
        hole(-4, 84),
        { a: -138, b: 82, f: [[0, FLOOR]], c: [[82, 160], [46, 172], [-138, 172]], liso: 0.35 },
        { a: -174, b: -108, f: [[-129, FLOOR], [-131, 114], [-138, 135], [-150, 138]], c: [[-124, 272], [-152, 266], [-174, 244]] },
        { a: -112, b: 34, f: [[0, 188]], c: [[34, 264], [-30, 276], [-96, 270]], liso: 0.5 },
        { a: 10, b: 133, f: F, c: C, out: true },
        crack,
      ] };
  }
  if (kind === 'larga') {
    // Un solo piso, larga y baja, con sótano: se baja por el agujero de atrás
    const { back: b, crack } = back(-256, -336);
    return { half: 245, bodyH: 138, mouth: 320, back: b, lofts: [],
      lobes: [
        { x: rr(-130, -60), h: rr(176, 206), r0: rr(100, 124), r1: rr(66, 84), lean: lean(10) },
        { x: 0, h: 132, r0: 205, r1: 70, lean: 0 },
        { x: rr(110, 140), h: rr(154, 190), r0: rr(64, 84), r1: rr(46, 60), lean: lean(8) },
        { x: rr(-222, -205), h: rr(160, 190), r0: 54, r1: rr(36, 46), lean: lean(6) },
      ],
      ducts: some([[-226, 145, -244, 270, CHIMNEY], [118, 112, 126 + lean(20), 280, CHIMNEY], [-60, 120, -50 + lean(24), 300, CHIMNEY], [190, 82, 206, 230, CHIMNEY]], 2),
      rooms: () => [
        { a: -262, b: 335, f: [...bump(at(228), 10), ...hump(at(108), 16, 14, 40), ...hump(at(-58), 32, 20, 58)], c: [[270, 106], [212, 92], [180, 94], [150, 114], [86, 114], [55, 94], [14, 124], [-120, 134], [-171, 150], [-225, 158], [-262, 132]] },
        crack, ...CELLAR,
      ] };
  }

  // La casona: dos pisos, ático en la torre y sótano. El caserón es ella con otra ala delante, de dos pisos y con su propio ático
  const big = kind === 'caseron', { back: b, crack } = back(-256, -336), F: Pts = [[60, 214], [32, 205], [10, 210], [-42, 180]], C: Pts = [[10, 278], [-42, 246]];
  const F2: Pts = [[392, 204], [350, 180]], C2: Pts = [[392, 264], [350, 254]], mouth = big ? 500 : 320;
  return { half: big ? 330 : 245, bodyH: 188, mouth, back: b,
    lofts: [{ from: -60, x: 24, f: F, c: C }, ...(big ? [{ from: 330, x: 402, f: F2, c: C2 }] : [])],
    lobes: [
      { x: -98, h: rr(288, 322), r0: rr(92, 112), r1: rr(59, 66), lean: lean(9) },
      { x: -15, h: 188, r0: 171, r1: 113, lean: 0 },
      { x: -222, h: rr(172, 212), r0: 62, r1: rr(36, 48), lean: lean(7) },
      { x: 118, h: rr(206, 218), r0: 90, r1: rr(66, 80), lean: lean(7) },
      ...(big ? [{ x: 306, h: rr(292, 350), r0: rr(96, 112), r1: rr(62, 74), lean: lean(10) }] : []),
    ],
    ducts: some([[-226, 145, -244, 270, CHIMNEY], [-100, 255, -112, 360, CHIMNEY], ...(big ? [[320, 252, 330 + lean(14), 420, CHIMNEY]] : [[172, 226, 180, 330, CHIMNEY]]) as HousePlan['ducts']], 2),
    rooms: () => [
      // planta baja: túnel, sala, paso bajo, fondo y patio
      { a: -262, b: mouth + 15, f: [...(big ? bump(at(330), 11) : []), ...hump(big ? 118 : 136), ...bump(at(-34), 11)],
        c: [...(big ? [[445, 106], [400, 98], [374, UNDER]] : [[270, 106], [232, 104], [208, 100], [196, UNDER]]) as Pts, [-158, UNDER], [-171, 150], [-225, 158], [-262, 132]] },
      hole(big ? 104 : 122, big ? 194 : 208),
      { a: -122, b: big ? 194 : 206, f: bump(at(48), 9, FLOOR), c: [[206, 206], [188, 238], [106, 238], [62, 200], [26, 188], [-6, 184], [-30, 172], [-136, 172]], liso: 0.35 },    // piso
      { a: -156, b: -92, f: [[-113, FLOOR], [-115, 114], [-122, 131], [-134, 134]], c: [[-108, 268], [-136, 262], [-156, 240]] },                 // el escalón del ático
      { a: -96, b: -42, f: [[0, 180]], c: [[-122, 268], [-80, 264], [-42, 250]] },                                   // ático
      { a: -48, b: 60, f: F, c: C, out: true },                                                                      // grieta al tejado
      // la otra ala: el piso sigue por debajo de su ático, y se sube a él desde otro lomo, a través de su suelo
      ...(big ? [
        { a: 190, b: 378, f: hump(258, 48, 14, 58, FLOOR), c: [[378, 160], [360, 172], [274, 172], [267, 255], [250, 262], [214, 240], [200, 206]] as Pts, liso: 0.35 },
        { a: 262, b: 354, f: [[0, 180]] as Pts, c: [[362, 250], [330, 264], [297, 262]] as Pts, liso: 0.5 },
        { a: 330, b: 451, f: F2, c: C2, out: true },
      ] : []),
      crack, ...CELLAR,
    ] };
}
