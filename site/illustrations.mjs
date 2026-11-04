/**
 * Sua's illustration set — hand-authored flat vector, emitted as .svg assets.
 *
 * WHY THESE ARE DRAWN HERE RATHER THAN SOURCED
 * Stock art would mean a licence to track and faces that are not from here.
 * Sua is a Ghanaian product and the people in these pictures are Ghanaian, which
 * is not a detail a stock library gets right by accident. Drawing them as code
 * also means they are diffable, weigh a few kilobytes each, stay crisp at any
 * size, and share one palette with the apps by construction rather than by a
 * designer remembering to.
 *
 * THE ONE RULE THAT MATTERS: every illustration carries its own background
 * plate. They are loaded with <img>, so they cannot see the page's CSS custom
 * properties and cannot react to `prefers-color-scheme`. A picture that assumed
 * a cream page behind it would sit as a bright rectangle in dark mode. Carrying
 * the plate makes each one correct on any surface — which is also what the Uber
 * reference does.
 *
 * NO TEXT, EVER. A font named inside an <img>-loaded SVG is not the page's
 * font, and would fall back to whatever the browser has. Where a picture needs
 * to suggest writing, it uses bars.
 */

/**
 * The palette is the apps' theme tokens, plus the skin and scenery tones that
 * only pictures need. Keep the first block in step with
 * `mobile/packages/mobile-core/src/theme/index.ts`.
 */
const C = {
  // from the app theme
  cream: '#F2EEE4',
  sand: '#ECE7DC',
  border: '#E0DACA',
  green: '#0F6B4F',
  greenDark: '#0B5740',
  mint: '#E9F2ED',
  gold: '#E0A33B',
  coral: '#C85126',
  ink: '#16241D',
  white: '#FFFFFF',
  // scenery
  wall: '#EFE7D7',
  floor: '#DCCFB5',
  deepGreen: '#08402F',
  leaf: '#1E7A58',
  sky: '#BCD8D8',
  dusk: '#F2C87E',
  sunset: '#E79A6A',
  terracotta: '#B4552B',
  shadow: '#CDBE9F',
  // people — warm brown tones, the range this product is actually for
  skinDeep: '#6B4226',
  skin: '#8A5A33',
  skinLight: '#A97244',
  hair: '#1C1310',
};

/** Rounded-rect shorthand. */
const r = (x, y, w, h, rad, fill, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rad}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;

const c = (cx, cy, rad, fill, extra = '') =>
  `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;

const p = (d, fill, extra = '') => `<path d="${d}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;

/** A stroked path, for things that read better as a line than as a sliver. */
const line = (d, stroke, w, extra = '') =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra ? ' ' + extra : ''}/>`;

const g = (transform, ...children) => `<g transform="${transform}">${children.join('')}</g>`;

/* ------------------------------------------------------------------ *
 * Primitives shared across the set — this is what keeps twelve        *
 * separate pictures looking like one family rather than twelve moods. *
 * ------------------------------------------------------------------ */

/**
 * A person from the chest up, in three-quarter view.
 *
 * Faces carry a single eye and no mouth. That is a deliberate choice, not a
 * shortcut: a hand-drawn mouth is where this style stops looking designed and
 * starts looking like clip art, and a neutral face lets a reader see whoever
 * they need to see.
 */
function bust({ x, y, s = 1, skin = C.skin, top = C.green, hair = 'afro', facing = 1, torso = 96 }) {
  const f = facing; // 1 faces right, -1 faces left
  const hairShape =
    hair === 'afro'
      ? c(0, -6, 25, C.hair)
      : hair === 'braids'
        ? [
            c(0, -8, 24, C.hair),
            r(-26, -10, 9, 44, 4.5, C.hair),
            r(17, -10, 9, 44, 4.5, C.hair),
          ].join('')
        : hair === 'short'
          ? c(0, -8, 23, C.hair)
          : c(0, -7, 24, C.hair);

  return g(
    `translate(${x} ${y}) scale(${s * f} ${s})`,
    // Shoulders, then straight sides. A long `torso` runs the figure off the
    // bottom of the frame, which reads as a deliberate crop — but only if the
    // body stops widening: carrying the shoulder curve all the way down turns
    // every cropped figure into a cone.
    p(`M-37,${torso} L-41,74 C-41,53 -23,38 0,38 C23,38 41,53 41,74 L37,${torso} Z`, top),
    // collar
    p('M-14,40 L0,56 L14,40 C9,37 -9,37 -14,40 Z', C.white),
    // neck
    r(-10, 16, 20, 26, 9, skin),
    // head
    c(0, 0, 21, skin),
    // hair
    hairShape,
    // ear
    c(f > 0 ? 19 : -19, 2, 4.5, skin),
    // one eye, no mouth
    c(8, 1, 2.6, C.ink),
  );
}

/**
 * An arm, drawn in the picture's own coordinates rather than inside `bust`.
 *
 * It has to reach things the bust knows nothing about — a phone, a table, a
 * book — and the bust group is mirrored by `facing`, which would flip any
 * destination given to it.
 */
function arm(sx, sy, ex, ey, skin = C.skin, { bend = 0.55, w = 22, hand = 12 } = {}) {
  const mx = sx + (ex - sx) * bend;
  const my = sy + (ey - sy) * bend + Math.abs(ex - sx) * 0.14;
  return line(`M${sx},${sy} Q${mx},${my} ${ex},${ey}`, skin, w) + c(ex, ey, hand, skin);
}

/** A tapered arrowhead, for the flows that need to read in one direction. */
function head(x, y, angle, size = 13, fill = C.green) {
  return g(
    `translate(${x} ${y}) rotate(${angle})`,
    p(`M${size},0 L${-size * 0.7},${size * 0.72} L${-size * 0.28},0 L${-size * 0.7},${-size * 0.72} Z`, fill),
  );
}

/** The foreground plant that anchors a room scene. */
function plant(x, y, s = 1, flip = 1) {
  const leaf = (rot, len, w) =>
    g(
      `rotate(${rot})`,
      p(`M0,0 C${-w},${-len * 0.45} ${-w * 0.5},${-len} 0,${-len} C${w * 0.5},${-len} ${w},${-len * 0.45} 0,0 Z`, C.leaf),
      line(`M0,0 L0,${-len * 0.92}`, C.deepGreen, 2.5, 'opacity="0.45"'),
    );
  return g(
    `translate(${x} ${y}) scale(${s * flip} ${s})`,
    // pot
    p('M-42,0 L42,0 L32,74 L-32,74 Z', C.terracotta),
    r(-48, -12, 96, 20, 6, C.coral),
    // soil
    r(-38, -12, 76, 8, 4, C.deepGreen),
    // fronds
    g('translate(0 -14)', leaf(-38, 128, 40), leaf(-12, 156, 44), leaf(14, 140, 42), leaf(40, 112, 38), leaf(-62, 92, 32), leaf(62, 86, 30)),
  );
}

/** A palm, for what is outside the window. */
function palm(x, y, s = 1, tone = C.deepGreen) {
  const frond = (rot, len) =>
    g(`rotate(${rot})`, p(`M0,0 C${len * 0.3},${-len * 0.42} ${len * 0.8},${-len * 0.3} ${len},${len * 0.08} C${len * 0.7},${-len * 0.08} ${len * 0.3},${-len * 0.06} 0,${len * 0.14} Z`, tone));
  return g(
    `translate(${x} ${y}) scale(${s})`,
    line('M0,0 C-4,-40 -2,-80 4,-116', tone, 9),
    g('translate(4 -116)', frond(-160, 54), frond(-115, 60), frond(-60, 56), frond(-20, 50), frond(25, 46), frond(70, 40)),
  );
}

/**
 * A phone. `screen` is SVG drawn inside the glass, with 0,0 at its top-left and
 * the screen's own width/height as the coordinate space.
 */
function phone(x, y, w, h, screen, { body = C.ink, glass = C.cream } = {}) {
  const bez = w * 0.045;
  const id = `ph${Math.round(x)}x${Math.round(y)}`;
  return g(
    `translate(${x} ${y})`,
    r(0, 0, w, h, w * 0.12, body),
    r(bez, bez, w - bez * 2, h - bez * 2, w * 0.095, glass),
    `<clipPath id="${id}"><rect x="${bez}" y="${bez}" width="${w - bez * 2}" height="${h - bez * 2}" rx="${w * 0.095}"/></clipPath>`,
    `<g clip-path="url(#${id})" transform="translate(${bez} ${bez})">${screen}</g>`,
    // speaker notch
    r(w / 2 - w * 0.11, bez + 5, w * 0.22, 5, 2.5, body),
  );
}

/** Bars that stand in for a line of writing. */
function textLines(x, y, w, n, { gap = 13, h = 7, fill = C.border, last = 0.55 } = {}) {
  return Array.from({ length: n }, (_, i) =>
    r(x, y + i * gap, i === n - 1 ? w * last : w, h, h / 2, fill),
  ).join('');
}

/** The green check-in badge that appears across several pictures. */
function tick(x, y, s = 1, ring = C.green, mark = C.white) {
  return g(
    `translate(${x} ${y}) scale(${s})`,
    c(0, 0, 20, ring),
    line('M-9,0 L-2.5,7 L9.5,-6.5', mark, 5),
  );
}

/** A wrapper that stamps the shared plate, rounding and sizing on every piece. */
function svg(w, h, plate, body, { radius = 0 } = {}) {
  const bg = radius
    ? r(0, 0, w, h, radius, plate)
    : `<rect width="${w}" height="${h}" fill="${plate}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" fill="none">${bg}${body}</svg>`;
}

/* ------------------------------------------------------------------ *
 * The room — the hero's shared stage, so the two hero variants are    *
 * recognisably the same place.                                        *
 * ------------------------------------------------------------------ */

function room(w, h, { horizon }) {
  return [
    `<rect width="${w}" height="${h}" fill="${C.wall}"/>`,
    r(0, horizon, w, h - horizon, 0, C.floor),
    // the light the window throws across the floor
    p(`M${w * 0.42},${horizon} L${w * 0.95},${horizon} L${w},${h} L${w * 0.2},${h} Z`, C.dusk, 'opacity="0.26"'),
  ].join('');
}

/** The window, with Accra outside it. */
function window_(x, y, w, h) {
  const inner = [
    // sky, in flat bands rather than a gradient
    r(0, 0, w, h, 0, C.sky),
    r(0, h * 0.3, w, h * 0.34, 0, C.dusk),
    r(0, h * 0.58, w, h * 0.42, 0, C.sunset),
    // sun
    c(w * 0.7, h * 0.42, 26, '#F7DCA6'),
    // the city, low and far off
    p(
      `M0,${h * 0.66} L${w * 0.08},${h * 0.66} L${w * 0.08},${h * 0.56} L${w * 0.16},${h * 0.56} L${w * 0.16},${h * 0.63} L${w * 0.27},${h * 0.63} L${w * 0.27},${h * 0.5} L${w * 0.36},${h * 0.5} L${w * 0.36},${h * 0.62} L${w * 0.5},${h * 0.62} L${w * 0.5},${h * 0.57} L${w * 0.62},${h * 0.57} L${w * 0.62},${h * 0.66} L${w},${h * 0.66} L${w},${h} L0,${h} Z`,
      C.deepGreen,
      'opacity="0.22"',
    ),
    // ground
    r(0, h * 0.74, w, h * 0.26, 0, '#C98B5E'),
    palm(w * 0.2, h * 0.8, 0.72),
    palm(w * 0.84, h * 0.86, 0.56),
  ].join('');
  const id = `win${Math.round(x)}`;
  // An arched top over straight sides. A rounded rect with a radius this big
  // closes into a circle and the whole thing reads as a porthole.
  const arch = `M0,${h} L0,${w / 2} A${w / 2},${w / 2} 0 0 1 ${w},${w / 2} L${w},${h} Z`;
  return g(
    `translate(${x} ${y})`,
    `<clipPath id="${id}"><path d="${arch}"/></clipPath>`,
    `<g clip-path="url(#${id})">${inner}</g>`,
    // sill, frame and mullion
    `<path d="${arch}" fill="none" stroke="${C.white}" stroke-width="12"/>`,
    r(w / 2 - 4, w * 0.16, 8, h - w * 0.16, 0, C.white),
    r(0, h * 0.52, w, 8, 0, C.white),
    r(-14, h - 6, w + 28, 16, 5, C.white),
  );
}

/* ------------------------------------------------------------------ *
 * The pictures                                                        *
 * ------------------------------------------------------------------ */

/** Hero, families: the lesson actually happening, at the family's own table. */
function heroFamily() {
  const W = 880,
    H = 620,
    horizon = 448,
    tableY = 470;
  // Shoulder points, so the arms start where the arms are.
  const tutorS = 1.16,
    tutorX = 262,
    tutorY = 330;
  const childS = 0.94,
    childX = 566,
    childY = 350;
  return svg(
    W,
    H,
    C.wall,
    [
      room(W, H, { horizon }),
      window_(486, 54, 290, 334),
      // the table, and the shadow it sits in
      `<ellipse cx="400" cy="556" rx="300" ry="26" fill="${C.shadow}" opacity="0.45"/>`,
      // tutor, leaning in from the left; torso runs behind the table
      bust({ x: tutorX, y: tutorY, s: tutorS, skin: C.skinDeep, top: C.green, hair: 'short', facing: 1, torso: (tableY - tutorY) / tutorS + 24 }),
      arm(tutorX + 34 * tutorS, tutorY + 58 * tutorS, 392, 454, C.skinDeep, { w: 24 }),
      // child, opposite
      bust({ x: childX, y: childY, s: childS, skin: C.skinLight, top: C.gold, hair: 'braids', facing: -1, torso: (tableY - childY) / childS + 24 }),
      arm(childX - 34 * childS, childY + 58 * childS, 496, 452, C.skinLight, { w: 20, hand: 10 }),
      // the table top goes over both of them
      r(118, tableY, 566, 26, 13, C.green),
      r(166, tableY + 26, 20, 104, 8, C.greenDark),
      r(616, tableY + 26, 20, 104, 8, C.greenDark),
      // the open exercise book between them
      g(
        `translate(360 ${tableY - 54}) rotate(-3)`,
        `<ellipse cx="82" cy="58" rx="86" ry="10" fill="${C.ink}" opacity="0.1"/>`,
        r(0, 0, 164, 56, 6, C.white),
        r(79, 0, 6, 56, 3, '#EFEBE1'),
        textLines(14, 12, 56, 3, { gap: 14, h: 5, fill: C.border, last: 0.62 }),
        textLines(96, 12, 56, 3, { gap: 14, h: 5, fill: C.border, last: 0.42 }),
      ),
      // a pencil on the table
      line('M538,466 L582,456', C.gold, 8),
      // the badge that says this tutor was checked
      tick(196, 292, 1.1),
      // foreground plant
      plant(72, 566, 1.02),
    ].join(''),
    { radius: 28 },
  );
}

/**
 * Hero, tutors: the same room and the same table as the families hero — on
 * purpose, so the two sides of the toggle are recognisably one product — but
 * seen as a job. Seated, because a standing torso with no legs reads as a cone.
 */
function heroTutor() {
  const W = 880,
    H = 620,
    horizon = 448,
    tableY = 470;
  const s = 1.3,
    fx = 268,
    fy = 300;
  const screen = [
    r(0, 0, 178, 296, 0, C.white),
    r(0, 0, 178, 78, 0, C.green),
    r(16, 20, 68, 8, 4, C.white, 'opacity="0.5"'),
    r(16, 36, 104, 17, 6, C.white),
    // paid this month
    r(14, 94, 150, 56, 13, C.gold),
    r(28, 108, 44, 7, 3.5, C.ink, 'opacity="0.38"'),
    r(28, 123, 80, 14, 6, C.ink, 'opacity="0.72"'),
    // the lessons it came from
    ...[0, 1, 2].map((i) =>
      [
        r(14, 166 + i * 42, 150, 34, 11, C.sand),
        c(34, 183 + i * 42, 10, i === 0 ? C.green : C.mint),
        r(52, 175 + i * 42, 58, 7, 3.5, C.border),
        r(52, 187 + i * 42, 34, 6, 3, C.border),
      ].join(''),
    ),
  ].join('');

  return svg(
    W,
    H,
    C.wall,
    [
      room(W, H, { horizon }),
      window_(120, 50, 234, 300),
      `<ellipse cx="420" cy="556" rx="300" ry="26" fill="${C.shadow}" opacity="0.45"/>`,
      // the tutor, seated; torso tucks behind the table like the families hero
      bust({ x: fx, y: fy, s, skin: C.skin, top: C.green, hair: 'afro', facing: 1, torso: (tableY - fy) / s + 24 }),
      // the table
      r(118, tableY, 566, 26, 13, C.green),
      r(166, tableY + 26, 20, 104, 8, C.greenDark),
      r(616, tableY + 26, 20, 104, 8, C.greenDark),
      // this month's earnings, held up
      `<ellipse cx="564" cy="488" rx="104" ry="12" fill="${C.ink}" opacity="0.09"/>`,
      phone(470, 158, 196, 326, screen),
      // the hand holding it
      arm(fx + 36 * s, fy + 58 * s, 478, 422, C.skin, { w: 20, hand: 11, bend: 0.46 }),
      // paid per lesson, sitting on the table
      g(
        `translate(690 ${tableY})`,
        ...[0, 1, 2, 3].map((i) =>
          [
            r(-40, -i * 17 - 13, 80, 13, 0, '#C08326'),
            `<ellipse cx="0" cy="${-i * 17 - 13}" rx="40" ry="13" fill="#C08326"/>`,
          ].join(''),
        ),
        `<ellipse cx="0" cy="-64" rx="40" ry="13" fill="${C.gold}"/>`,
        c(0, -64, 9, C.white, 'opacity="0.4"'),
      ),
      tick(402, 238, 1.1),
      plant(72, 566, 1.02),
    ].join(''),
    { radius: 28 },
  );
}

/* ---- the four small card spots ---------------------------------- */

const SPOT_W = 240;
const SPOT_H = 180;

/** Find a tutor — a search over a shortlist. */
function spotFind() {
  return svg(
    SPOT_W,
    SPOT_H,
    C.mint,
    [
      r(28, 34, 184, 118, 16, C.white),
      // the search field
      r(44, 48, 152, 26, 13, C.sand),
      c(60, 61, 7, 'none', `stroke="${C.green}" stroke-width="3"`),
      line('M65,66 L71,72', C.green, 3),
      r(80, 57, 62, 8, 4, C.border),
      // two results, the first chosen
      ...[0, 1].map((i) =>
        [
          r(44, 86 + i * 32, 152, 26, 9, i === 0 ? C.mint : C.white),
          c(58, 99 + i * 32, 10, i === 0 ? C.green : C.sand),
          r(74, 93 + i * 32, 54, 7, 3.5, C.border),
          r(74, 104 + i * 32, 34, 5, 2.5, C.border),
          i === 0 ? tick(180, 99, 0.42) : r(170, 95 + i * 32, 20, 7, 3.5, C.sand),
        ].join(''),
      ),
    ].join(''),
    { radius: 20 },
  );
}

/** Verified — the Ghana Card and the person it belongs to. */
function spotVerified() {
  const avatar = (x, y, rad, skin) =>
    g(
      `translate(${x} ${y})`,
      c(0, 0, rad, C.sand),
      `<clipPath id="av${x}"><circle r="${rad}"/></clipPath>`,
      `<g clip-path="url(#av${x})">` +
        c(0, 2, rad * 0.78, C.hair) +
        c(0, 5, rad * 0.64, skin) +
        p(`M${-rad},${rad} C${-rad},${rad * 0.2} ${-rad * 0.5},${rad * 0.05} 0,${rad * 0.05} C${rad * 0.5},${rad * 0.05} ${rad},${rad * 0.2} ${rad},${rad} Z`, C.green) +
        '</g>',
    );
  return svg(
    SPOT_W,
    SPOT_H,
    C.sand,
    [
      g(
        'translate(26 30) rotate(-4)',
        `<rect x="2" y="6" width="156" height="98" rx="13" fill="${C.ink}" opacity="0.07"/>`,
        r(0, 0, 156, 98, 13, C.white),
        p(`M0,13 A13,13 0 0 1 13,0 L143,0 A13,13 0 0 1 156,13 L156,22 L0,22 Z`, C.green),
        avatar(40, 60, 22, C.skin),
        textLines(74, 40, 64, 3, { gap: 13, h: 6 }),
      ),
      tick(182, 122, 1.25),
    ].join(''),
    { radius: 20 },
  );
}

/** Escrow — money held by the platform, not handed to a stranger. */
function spotEscrow() {
  return svg(
    SPOT_W,
    SPOT_H,
    '#FBF1DC',
    [
      // the shield
      p('M120,30 L176,52 C176,108 152,134 120,150 C88,134 64,108 64,52 Z', C.green),
      p('M120,42 L164,59 C164,103 146,123 120,137 C94,123 76,103 76,59 Z', '#13805F'),
      // coins inside it
      ...[0, 1].map((i) =>
        `<ellipse cx="120" cy="${96 - i * 18}" rx="30" ry="10" fill="${i === 1 ? C.gold : '#C98A26'}"/>`,
      ),
      r(90, 78, 60, 10, 0, '#C98A26'),
      `<ellipse cx="120" cy="78" rx="30" ry="10" fill="${C.gold}"/>`,
      // the lock on top
      p('M120,52 a13,13 0 0 1 13,13 v7 h-9 v-7 a4,4 0 0 0 -8,0 v7 h-9 v-7 a13,13 0 0 1 13,-13 Z', C.white),
      r(106, 70, 28, 22, 6, C.white),
    ].join(''),
    { radius: 20 },
  );
}

/** Check-in — both phones, one code, nobody taking the other's word for it. */
function spotCheckin() {
  const qr = (x, y, s) => {
    const cells = [
      [0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2],
      [4, 0], [5, 0], [6, 0], [4, 1], [6, 1], [4, 2], [5, 2], [6, 2],
      [0, 4], [1, 4], [2, 4], [0, 5], [2, 5], [0, 6], [1, 6], [2, 6],
      [4, 4], [5, 5], [6, 4], [4, 6], [6, 6], [5, 4],
    ];
    return g(
      `translate(${x} ${y}) scale(${s})`,
      ...cells.map(([cx, cy]) => r(cx * 8, cy * 8, 7, 7, 1.5, C.ink)),
    );
  };
  return svg(
    SPOT_W,
    SPOT_H,
    C.mint,
    [
      // tutor's phone, showing the code
      g('translate(0 0)', phone(34, 30, 74, 124, [r(0, 0, 68, 112, 0, C.white), qr(8, 26, 0.95)].join(''), { glass: C.white })),
      // family's phone, scanning it
      g('translate(0 0)', phone(132, 44, 74, 124, [r(0, 0, 68, 112, 0, C.green), line('M14,30 L14,20 L24,20 M44,20 L54,20 L54,30 M54,74 L54,84 L44,84 M24,84 L14,84 L14,74', C.white, 4), r(12, 50, 44, 4, 2, C.gold)].join(''), { glass: C.green })),
      // the handshake between them
      line('M112,92 L128,92', C.green, 4, 'stroke-dasharray="2 7"'),
      tick(120, 136, 0.72),
    ].join(''),
    { radius: 20 },
  );
}

/* ---- the escrow panel, the page's one big explanatory picture ---- */

function escrowFlow() {
  const W = 620,
    H = 520;
  const person = (x, y, skin, top, pill) =>
    g(
      `translate(${x} ${y})`,
      `<rect x="4" y="9" width="190" height="104" rx="20" fill="${C.ink}" opacity="0.07"/>`,
      r(0, 0, 190, 104, 20, C.sand),
      c(48, 52, 25, C.white),
      c(48, 49, 19, C.hair),
      c(48, 55, 16, skin),
      p('M27,84 C27,66 36,59 48,59 C60,59 69,66 69,84 Z', top),
      textLines(88, 32, 78, 2, { gap: 17, h: 8, last: 0.56 }),
      r(88, 72, pill, 18, 9, top),
    );

  return svg(
    W,
    H,
    C.white,
    [
      // 1 — the family funds a month
      person(26, 30, C.skinLight, C.coral, 60),
      // 2 — Sua holds it. Centre of the picture, because it is the whole point.
      g(
        'translate(280 230)',
        c(0, 0, 104, C.mint),
        p('M0,-84 L68,-56 C68,12 37,46 0,66 C-37,46 -68,12 -68,-56 Z', C.green),
        r(-26, -14, 52, 16, 0, '#C08326'),
        `<ellipse cx="0" cy="2" rx="26" ry="9" fill="${C.gold}"/>`,
        `<ellipse cx="0" cy="-14" rx="26" ry="9" fill="${C.gold}"/>`,
        p('M0,-50 a13,13 0 0 1 13,13 v7 h-8 v-7 a5,5 0 0 0 -10,0 v7 h-8 v-7 a13,13 0 0 1 13,-13 Z', C.white),
        r(-15, -32, 30, 21, 6, C.white),
      ),
      // 3 — and the tutor is paid
      person(396, 396, C.skinDeep, C.green, 54),
      // in
      line('M220,86 C268,96 272,118 262,150', C.green, 5, 'stroke-dasharray="4 10"'),
      head(260, 156, 104),
      // out
      line('M344,300 C372,340 384,364 398,392', C.green, 5, 'stroke-dasharray="4 10"'),
      head(402, 398, 62),
      // the gate the money has to pass: the lesson has to have happened
      g(
        'translate(410 332)',
        `<rect x="-106" y="-22" width="220" height="56" rx="28" fill="${C.ink}" opacity="0.08"/>`,
        r(-108, -28, 220, 56, 28, C.gold),
        tick(-74, 0, 0.86, C.white, C.gold),
        r(-44, -14, 124, 10, 5, C.ink, 'opacity="0.5"'),
        r(-44, 4, 80, 10, 5, C.ink, 'opacity="0.26"'),
      ),
    ].join(''),
    { radius: 24 },
  );
}

/* ---- the three wide feature images ------------------------------ */

const FEAT_W = 560;
const FEAT_H = 380;

/** Verification: a person reviews this, not a form. */
function featVerified() {
  return svg(
    FEAT_W,
    FEAT_H,
    C.mint,
    [
      `<ellipse cx="280" cy="332" rx="210" ry="24" fill="${C.green}" opacity="0.1"/>`,
      // a desk with documents being checked
      r(96, 72, 290, 220, 20, C.white),
      r(96, 72, 290, 44, 0, C.sand),
      `<path d="M96,92 A20,20 0 0 1 116,72 L366,72 A20,20 0 0 1 386,92 L386,116 L96,116 Z" fill="${C.sand}"/>`,
      c(120, 94, 6, C.coral),
      c(140, 94, 6, C.gold),
      c(160, 94, 6, C.green),
      // the documents in review
      ...[0, 1, 2].map((i) =>
        [
          r(124, 140 + i * 50, 234, 38, 10, i === 2 ? C.sand : C.mint),
          r(140, 152 + i * 50, 14, 14, 4, i === 2 ? C.border : C.green),
          r(166, 152 + i * 50, 104, 7, 3.5, C.border),
          r(166, 164 + i * 50, 66, 6, 3, C.border),
          i === 2 ? r(300, 152 + i * 50, 42, 14, 7, C.border) : tick(320, 159 + i * 50, 0.5),
        ].join(''),
      ),
      // the reviewer, at the edge of the frame
      bust({ x: 456, y: 168, s: 0.86, skin: C.skinDeep, top: C.green, hair: 'short', facing: -1, torso: (FEAT_H - 168) / 0.86 }),
      // magnifier over the stack
      g('translate(150 250) rotate(-18)', c(0, 0, 34, 'none', `stroke="${C.gold}" stroke-width="9"`), line('M24,24 L48,48', C.gold, 10)),
    ].join(''),
    { radius: 22 },
  );
}

/** One session, up to three subjects, charged once. */
function featSession() {
  return svg(
    FEAT_W,
    FEAT_H,
    C.sand,
    [
      `<ellipse cx="206" cy="326" rx="170" ry="20" fill="${C.ink}" opacity="0.07"/>`,
      // the session
      r(38, 44, 330, 268, 22, C.white),
      r(60, 66, 286, 58, 14, C.green),
      r(78, 82, 92, 11, 5.5, C.white, 'opacity="0.95"'),
      r(78, 100, 150, 9, 4.5, C.white, 'opacity="0.5"'),
      // the three subjects it covers
      ...[0, 1, 2].map((i) =>
        [
          r(60, 144 + i * 52, 286, 42, 13, C.mint),
          c(84, 165 + i * 52, 11, [C.green, C.gold, C.coral][i]),
          r(106, 158 + i * 52, 118 - i * 16, 9, 4.5, C.border),
          r(106, 172 + i * 52, 72, 7, 3.5, C.border),
        ].join(''),
      ),
      // the bracket that gathers all three into one
      line('M384,150 L396,150 L396,202 L408,206 L396,210 L396,262 L384,262', C.gold, 5),
      // one charge, not three
      g(
        'translate(478 206)',
        `<rect x="-56" y="-32" width="112" height="72" rx="20" fill="${C.ink}" opacity="0.08"/>`,
        r(-58, -36, 112, 72, 20, C.gold),
        r(-34, -18, 68, 12, 6, C.ink, 'opacity="0.68"'),
        r(-34, 4, 44, 9, 4.5, C.ink, 'opacity="0.38"'),
      ),
    ].join(''),
    { radius: 22 },
  );
}

/** A written report, every month. */
function featProgress() {
  return svg(
    FEAT_W,
    FEAT_H,
    '#FBF1DC',
    [
      `<ellipse cx="280" cy="332" rx="190" ry="22" fill="${C.gold}" opacity="0.18"/>`,
      // the report
      g(
        'translate(108 54) rotate(-3)',
        r(0, 0, 250, 262, 18, C.white),
        r(26, 30, 108, 12, 6, C.green),
        r(26, 54, 170, 8, 4, C.border),
        // a small bar chart of months
        g(
          'translate(26 94)',
          ...[48, 72, 60, 96, 84, 116].map((hgt, i) =>
            r(i * 32, 116 - hgt, 20, hgt, 7, i === 5 ? C.green : C.mint),
          ),
          r(0, 120, 196, 4, 2, C.border),
        ),
        textLines(26, 238, 170, 1, { h: 8 }),
        r(26, 206, 198, 20, 10, C.mint),
        r(38, 212, 92, 8, 4, C.green),
      ),
      // the parent reading it
      bust({ x: 444, y: 146, s: 0.92, skin: C.skinLight, top: C.coral, hair: 'braids', facing: -1, torso: (FEAT_H - 146) / 0.92 }),
      // a gold star for the month that went well
      p('M196,300 L205,320 L227,323 L211,338 L215,360 L196,349 L177,360 L181,338 L165,323 L187,320 Z', C.gold),
    ].join(''),
    { radius: 22 },
  );
}

/** The dark child-safety band. Drawn on deep green so it sits in that section. */
function safety() {
  const W = 540,
    H = 420;
  return svg(
    W,
    H,
    '#0A3328',
    [
      c(270, 196, 150, '#0E4635'),
      c(270, 196, 110, '#115340'),
      // the shield
      p('M270,96 L352,128 C352,208 316,246 270,266 C224,246 188,208 188,128 Z', C.mint),
      p('M270,112 L338,138 C338,202 308,234 270,251 C232,234 202,202 202,138 Z', C.white),
      // a child, held inside it
      c(270, 168, 24, C.skinLight),
      c(270, 160, 23, C.hair),
      c(270, 170, 20, C.skinLight),
      c(279, 170, 3, C.ink),
      p('M236,232 C236,206 250,194 270,194 C290,194 304,206 304,232 Z', C.green),
      // the people around it
      ...[
        [96, 300, C.skinDeep, C.gold],
        [444, 300, C.skin, C.coral],
      ].map(([x, y, skin, top]) => bust({ x, y, s: 0.72, skin, top, hair: 'afro', facing: x < 270 ? 1 : -1, torso: (H - y) / 0.72 })),
      // the line that says someone is actually listening
      line('M156,296 C200,262 232,250 262,246', C.gold, 4, 'stroke-dasharray="3 9"'),
      line('M384,296 C340,262 308,250 278,246', C.gold, 4, 'stroke-dasharray="3 9"'),
      tick(270, 316, 1.1, C.gold, '#0A3328'),
    ].join(''),
    { radius: 24 },
  );
}

/** The two apps, side by side, for the download section. */
function apps() {
  const W = 520,
    H = 420;
  const parentScreen = [
    r(0, 0, 196, 356, 0, C.cream),
    r(0, 0, 196, 104, 0, C.green),
    r(18, 30, 70, 9, 4.5, C.white, 'opacity="0.5"'),
    r(18, 48, 118, 18, 6, C.white),
    r(16, 120, 164, 70, 14, C.white),
    r(30, 136, 40, 40, 10, C.coral),
    r(82, 140, 76, 9, 4.5, C.border),
    r(82, 157, 52, 7, 3.5, C.border),
    r(16, 202, 164, 52, 14, C.white),
    c(42, 228, 15, C.mint),
    r(68, 218, 70, 8, 4, C.border),
    r(68, 233, 44, 6, 3, C.border),
    r(16, 266, 164, 52, 14, C.white),
    c(42, 292, 15, C.mint),
    r(68, 282, 82, 8, 4, C.border),
    r(68, 297, 38, 6, 3, C.border),
  ].join('');
  const tutorScreen = [
    r(0, 0, 196, 356, 0, C.cream),
    r(0, 0, 196, 104, 0, C.green),
    r(18, 30, 70, 9, 4.5, C.white, 'opacity="0.5"'),
    r(18, 48, 100, 18, 6, C.white),
    r(16, 120, 164, 86, 14, C.gold),
    r(32, 140, 58, 8, 4, C.ink, 'opacity="0.4"'),
    r(32, 158, 104, 18, 6, C.ink, 'opacity="0.75"'),
    ...[0, 1, 2].map((i) =>
      [
        r(16, 220 + i * 46, 164, 36, 12, C.white),
        c(38, 238 + i * 46, 11, i === 0 ? C.green : C.mint),
        r(58, 230 + i * 46, 64, 7, 3.5, C.border),
        r(58, 243 + i * 46, 40, 6, 3, C.border),
      ].join(''),
    ),
  ].join('');
  return svg(
    W,
    H,
    C.mint,
    [
      // Both run off the bottom edge — a deliberate crop, so neither needs a
      // shadow floating in the middle of the plate to look grounded.
      g('rotate(-4 150 210)', phone(40, 46, 216, 400, parentScreen)),
      g('rotate(4 372 210)', phone(262, 24, 216, 400, tutorScreen)),
    ].join(''),
    { radius: 22 },
  );
}

export const ILLUSTRATIONS = {
  'hero-family.svg': heroFamily,
  'hero-tutor.svg': heroTutor,
  'spot-find.svg': spotFind,
  'spot-verified.svg': spotVerified,
  'spot-escrow.svg': spotEscrow,
  'spot-checkin.svg': spotCheckin,
  'escrow-flow.svg': escrowFlow,
  'feat-verified.svg': featVerified,
  'feat-session.svg': featSession,
  'feat-progress.svg': featProgress,
  'safety.svg': safety,
  'apps.svg': apps,
};

export { C as PALETTE };
