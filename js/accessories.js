// Everything a sticker can wear, in sets. Drawn on a grid where a head is 1 wide, and up is negative.
// `at` says where it goes by itself: (0, 0) lands on top of the head, at its side, on the face, round the neck,
// behind the body, or beside the sticker. `behind` puts it at the back.
import { oval, both, star, heart, ring, shift } from './shapes.js';

const GOLD = '#ffc42e';
const p = (c, d, more) => ({ c, d, ...more });
const l = (c, d, line, more) => ({ c, d, line, ...more });
const balloon = (c, x, y, r) => [p(c, oval(x, y, r, r * 1.18) + `M${x} ${y + r * 1.1}L${x - r * 0.22} ${y + r * 1.42}L${x + r * 0.22} ${y + r * 1.42}Z`)];
const fluff = (x, y, r, count = 9) => oval(x, y, r * 0.8) + ring(count, a => oval(x + Math.cos(a) * r * 0.68, y + Math.sin(a) * r * 0.68, r * 0.38));
const lens = 'M-.43-.09Q-.26-.13-.08-.08Q-.06 .1-.24 .11Q-.41 .11-.43-.09Z';

const ITEMS = {
  // ---------- Party ----------
  partyhat: { name: 'Party hat', at: 'head', parts: [
    p('#8b5cf6', 'M-.33 .03L-.03-.8Q0-.86 .03-.8L.33 .03Q0 .17-.33 .03Z', { marks: [l('#ffb703', 'M-.5 .03L.5-.17', 0.085), l('#4cc9f0', 'M-.5-.2L.5-.4', 0.085), l('#ff8fab', 'M-.5-.43L.5-.63', 0.085)] }),
    p('#ffe066', ring(11, (_, i) => { const x = -0.34 + i * 0.068; return oval(x, 0.115 - x * x * 0.62, 0.05); })),
    p('#ff5d8f', fluff(0, -0.86, 0.13)),
  ] },
  crown: { name: 'Crown', at: 'head', parts: [
    p('#a3195b', 'M-.36 .02Q-.3-.24 0-.26Q.3-.24 .36 .02Z'),
    p(GOLD, 'M-.4 .05L-.47-.36L-.235-.16L0-.5L.235-.16L.47-.36L.4 .05Q0 .18-.4 .05Z', { metal: true }),
    l('#ffd45c', 'M-.4 .01Q0 .13 .4 .01', 0.1, { metal: true }),
    p('#ff3d6e', oval(0, 0.07, 0.055) + oval(-0.47, -0.38, 0.055) + oval(0.47, -0.38, 0.055)),
    p('#2fb8ff', oval(-0.21, 0.052, 0.042) + oval(0.21, 0.052, 0.042) + oval(0, -0.53, 0.065)),
  ] },
  starshades: { name: 'Star glasses', at: 'face', parts: [
    l('#ff3d8b', 'M-.1 0Q0-.05 .1 0', 0.05),
    p('#ff3d8b', both(star(0.25, 0, 0.26, 0.56, 5, 0.1))),
    p('#43217a', both(star(0.25, 0, 0.175, 0.56, 5, 0.1)), { marks: [l('#8a63d2', 'M-.36 .1L-.2-.14M.14 .1L.3-.14', 0.045)] }),
  ] },
  bowtie: { name: 'Bow tie', at: 'neck', parts: [
    p('#ff3d5a', both('M.02 0Q.14-.2 .34-.18Q.4 0 .34 .18Q.14 .2 .02 0Z'), { marks: [p('#ffffff', both(oval(0.28, -0.09, 0.03) + oval(0.18, 0.02, 0.03) + oval(0.3, 0.07, 0.03)))] }),
    p('#d61f45', 'M-.075-.08Q0-.11 .075-.08Q.095 0 .075 .08Q0 .11-.075 .08Q-.095 0-.075-.08Z'),
  ] },
  balloons: { name: 'Balloons', at: 'beside', behind: true, parts: [
    l('#8d99ae', 'M-.2-.2Q-.12 .15 0 .5M.18-.22Q.12 .15 0 .5M0-.42Q.03 .1 0 .5', 0.014),
    ...balloon('#3ddc97', 0, -0.62, 0.2), ...balloon('#ff4d6d', -0.23, -0.42, 0.2), ...balloon('#4cc9f0', 0.22, -0.42, 0.2),
  ] },
  cupcake: { name: 'Cupcake', at: 'head', parts: [
    p('#ff8fab', 'M-.3-.24L-.22 .06Q0 .12 .22 .06L.3-.24Z', { marks: [l('#e5608a', 'M-.2-.26L-.15 .1M-.1-.26L-.075 .12M0-.26L0 .12M.1-.26L.075 .12M.2-.26L.15 .1', 0.02)] }),
    p('#fff3e2', 'M-.35-.22Q-.42-.4-.26-.42Q-.28-.56-.12-.56Q-.08-.7 .03-.68Q.14-.68 .14-.55Q.29-.55 .26-.42Q.42-.4 .35-.22Q0-.12-.35-.22Z', { marks: [l('#ffd6a8', 'M-.27-.4Q0-.28 .3-.44M-.13-.55Q.04-.46 .17-.57', 0.025), l('#ff4d6d', 'M-.2-.3L-.16-.33M.2-.3L.23-.27', 0.026), l('#4cc9f0', 'M0-.25L.04-.24M-.03-.6L.01-.62', 0.026), l('#3ddc97', 'M-.08-.44L-.04-.46M.14-.42L.18-.4', 0.026)] }),
    l('#4cc9f0', 'M.01-.68L.01-.86', 0.055, { marks: [l('#ffffff', 'M-.05-.7L.06-.76M-.05-.79L.06-.85', 0.02)] }),
    p('#ffb703', 'M.01-1.02Q.08-.93 .01-.88Q-.06-.93 .01-1.02Z'),
  ] },

  // ---------- Cute ----------
  cat: { name: 'Cat ears', at: 'head', behind: true, parts: [
    p('#5b4a63', both('M.08 .12Q.16-.28 .36-.42Q.42-.45 .45-.38Q.53-.1 .5 .16Z')),
    p('#ff9ecb', both('M.18 .1Q.25-.17 .37-.29Q.45-.1 .43 .13Z')),
  ] },
  bunny: { name: 'Bunny ears', at: 'head', behind: true, parts: [
    p('#fff8fb', oval(-0.2, -0.38, 0.135, 0.5, -0.14) + 'M.09 .1Q.02-.5 .2-.78Q.28-.9 .42-.8Q.62-.66 .6-.42Q.5-.36 .42-.52Q.36-.3 .32 .1Z'),
    p('#ffadc9', oval(-0.2, -0.38, 0.07, 0.36, -0.14) + 'M.16 .02Q.12-.4 .24-.68Q.31-.5 .27 .02Z'),
  ] },
  bow: { name: 'Bow', at: 'side', parts: [
    p('#f0437f', both('M0 .02Q.05 .2 .2 .34L.24 .22L.34 .24Q.24 .06 0 .02Z')),
    p('#ff6b9d', both('M0 0C.1-.26 .42-.34 .43-.04C.44 .24 .14 .2 0 0Z'), { marks: [p('#e23e74', both('M.02 0C.14-.1 .25-.09 .3-.03C.24 .06 .13 .06 .02 0Z'))] }),
    p('#ff8fb8', oval(0, 0, 0.085, 0.1)),
  ] },
  flower: { name: 'Flowers', at: 'side', parts: [
    p('#3fae5a', oval(-0.24, 0.12, 0.13, 0.06, 0.6) + oval(0.24, 0.1, 0.13, 0.06, -0.5)),
    p('#ff9ecb', ring(5, a => oval(0.2 + Math.cos(a) * 0.08, -0.12 + Math.sin(a) * 0.08, 0.068))),
    p('#fff1a8', oval(0.2, -0.12, 0.045)),
    p('#ffffff', ring(8, a => oval(-0.04 + Math.cos(a) * 0.15, 0.02 + Math.sin(a) * 0.15, 0.095, 0.058, a))),
    p('#ffb703', oval(-0.04, 0.02, 0.085)),
  ] },
  blush: { name: 'Blush', at: 'face', parts: [
    p('#ff6f91', both(oval(0.42, 0.21, 0.16, 0.105)), { soft: true }),
    l('#ff3d6e', both('M.36 .24L.39 .17M.42 .25L.45 .18M.48 .24L.51 .17'), 0.018),
  ] },
  sprout: { name: 'Sprout', at: 'head', parts: [
    l('#4c9a3a', 'M0 .06Q.02-.12-.01-.24', 0.05),
    p('#6cc551', 'M-.01-.22Q-.12-.48-.42-.42Q-.34-.18-.01-.22Z', { marks: [l('#4c9a3a', 'M-.02-.24Q-.18-.32-.32-.37', 0.018)] }),
    p('#8bd968', 'M-.01-.23Q.08-.54 .42-.5Q.36-.2-.01-.23Z', { marks: [l('#4c9a3a', 'M0-.25Q.16-.36 .32-.43', 0.018)] }),
  ] },

  // ---------- Cool ----------
  shades: { name: 'Sunglasses', at: 'face', parts: [
    p('#23233a', 'M-.5-.14Q-.27-.19-.06-.13Q0-.1 .06-.13Q.27-.19 .5-.14L.47-.05Q.43 .16 .25 .16Q.08 .16 .05-.02Q0-.06-.05-.02Q-.08 .16-.25 .16Q-.43 .16-.47-.05Z'),
    p('#4b3f8f', lens + shift(lens, { flip: true }), { marks: [l('#a99cf5', 'M-.38 .14L-.24-.16M.12 .14L.26-.16', 0.05), l('#8374e0', 'M-.3 .14L-.16-.16M.2 .14L.34-.16', 0.02)] }),
  ] },
  headphones: { name: 'Headphones', at: 'head', parts: [
    l('#2f3047', 'M-.5 .5Q-.62-.13 0-.13Q.62-.13 .5 .5', 0.085),
    l('#5e60ce', 'M-.2-.1Q0-.14 .2-.1', 0.05),
    p('#ff4d6d', both(oval(0.46, 0.52, 0.085, 0.18, 0.08))),
    p('#2f3047', both(oval(0.54, 0.52, 0.1, 0.16, 0.08)), { marks: [p('#5e60ce', both(oval(0.55, 0.52, 0.05, 0.09, 0.08)))] }),
  ] },
  cap: { name: 'Cap', at: 'head', parts: [
    p('#1f4fd8', 'M.12 .02Q.5-.09 .84 .07Q.86 .15 .72 .15Q.4 .1 .1 .13Z'),
    p('#3a75ff', 'M-.42 .08Q-.47-.44 .02-.45Q.45-.43 .42 .06Q0 .16-.42 .08Z', { marks: [l('#1f4fd8', 'M.02-.46Q-.15-.2-.12 .16M.02-.46Q.3-.3 .3 .12', 0.018), l('#1f4fd8', 'M-.44 .04Q0 .12 .44 .02', 0.03)] }),
    p('#ffffff', star(0.11, -0.15, 0.115, 0.5)),
    p('#1f4fd8', oval(0.02, -0.46, 0.05, 0.03)),
  ] },
  chain: { name: 'Gold chain', at: 'neck', parts: [
    p(GOLD, Array.from({ length: 13 }, (_, i) => { const x = -0.42 + i * 0.07; return oval(x, 0.2 - x * x * 1.5, 0.05); }).join(''), { metal: true }),
    p('#ffcf47', star(0, 0.33, 0.15, 0.52), { metal: true }),
  ] },
  tophat: { name: 'Top hat', at: 'head', parts: [
    p('#262238', oval(0, 0.04, 0.5, 0.105)),
    p('#3a3454', 'M-.28 .04L-.33-.6Q0-.52 .33-.6L.28 .04Q0 .12-.28 .04Z', { marks: [l('#ff3d5a', 'M-.4-.09Q0 0 .4-.09', 0.13)] }),
    p('#4d466b', oval(0, -0.6, 0.33, 0.065)),
  ] },
  moustache: { name: 'Moustache', at: 'mouth', parts: [
    p('#4a2c20', both('M0-.03C.06-.12 .2-.11 .26-.02C.32 .05 .42 .02 .43-.07C.5 .1 .34 .19 .2 .15C.1 .13 .03 .09 0 .05Z')),
  ] },

  // ---------- Spooky ----------
  witch: { name: 'Witch hat', at: 'head', parts: [
    p('#33244f', 'M-.6 .06Q-.3-.07 0-.06Q.3-.07 .6 .06Q.3 .19 0 .18Q-.3 .19-.6 .06Z'),
    p('#4a3573', 'M-.3 .05Q-.2-.36-.12-.6Q-.02-.86 .26-.84Q.34-.82 .3-.74Q.16-.76 .13-.6Q.2-.3 .3 .05Q0 .15-.3 .05Z', { marks: [l('#ff8a1f', 'M-.4-.05Q0 .05 .4-.05', 0.115), l('#33244f', 'M-.1-.5Q.02-.42 .14-.52M-.14-.36Q-.02-.3 .05-.33', 0.02)] }),
    l(GOLD, 'M-.075-.08L.075-.08L.075 .06L-.075 .06Z', 0.035, { metal: true }),
  ] },
  horns: { name: 'Devil horns', at: 'head', parts: [
    p('#e5203a', both('M.14 .08Q.34-.02 .38-.2Q.4-.34 .34-.47Q.56-.34 .55-.1Q.53 .1 .38 .19Z'), { marks: [l('#a30f2b', both('M.26 .02Q.38 .03 .46 .12M.36-.08Q.46-.09 .55-.03M.4-.22Q.48-.24 .56-.2'), 0.02)] }),
  ] },
  batwings: { name: 'Bat wings', at: 'back', behind: true, parts: [
    p('#4a3573', both('M.1 .02Q.3-.42 .66-.5Q.68-.3 .98-.3Q1.12-.02 1.02 .28Q.9 .1 .76 .2Q.68 .08 .5 .24Q.4 .12 .1 .22Z'), { marks: [l('#33244f', both('M.66-.48Q.62-.1 .76 .2M.66-.48Q.48-.2 .5 .24M.66-.48Q.86-.2 1.02 .28'), 0.022)] }),
  ] },
  ghost: { name: 'Little ghost', at: 'beside', parts: [
    p('#f4f1ff', 'M-.22 .22Q-.26-.36 .01-.37Q.28-.36 .24 .2Q.26 .32 .36 .36Q.2 .42 .12 .3Q.05 .4-.03 .3Q-.1 .4-.17 .31Q-.21 .3-.22 .22Z'),
    p('#352a52', oval(-0.08, -0.13, 0.035, 0.052) + oval(0.09, -0.13, 0.035, 0.052) + oval(0.01, 0.01, 0.035, 0.045)),
    p('#ffb0cf', oval(-0.145, -0.03, 0.035, 0.022) + oval(0.155, -0.03, 0.035, 0.022)),
    p('#f4f1ff', oval(-0.25, 0.04, 0.07, 0.045, -0.6) + oval(0.27, -0.02, 0.07, 0.045, -0.7)),
  ] },
  pumpkin: { name: 'Pumpkin', at: 'beside', parts: [
    p('#4c9a3a', 'M-.04-.22Q-.07-.36 .04-.43L.11-.38Q.05-.32 .06-.22Z'),
    p('#ff8a1f', oval(-0.19, 0.03, 0.16, 0.24) + oval(0.19, 0.03, 0.16, 0.24) + oval(0, 0.03, 0.2, 0.26), { marks: [l('#d9630a', 'M-.1-.22Q-.2 .02-.1 .28M.1-.22Q.2 .02 .1 .28', 0.018)] }),
    p('#3d1d0a', both('M.05-.02L.12-.13L.19-.02Z') + 'M-.2 .08Q0 .14 .2 .08Q.14 .24 .05 .22L.03 .17L-.03 .17L-.05 .22Q-.15 .24-.2 .08Z'),
  ] },
  fangs: { name: 'Fangs', at: 'mouth', parts: [
    l('#7a1030', 'M-.2-.03Q0 .04 .2-.03', 0.035),
    p('#ffffff', both('M.05 0Q.12 .01 .18-.02Q.16 .12 .12 .19Q.07 .12 .05 0Z')),
    p('#e5203a', 'M.12 .22Q.17 .3 .12 .33Q.07 .3 .12 .22Z'),
  ] },

  // ---------- Winter ----------
  santa: { name: 'Santa hat', at: 'head', parts: [
    p('#e5263c', 'M-.41 .02Q-.36-.6 .1-.66Q.52-.66 .62-.2L.5-.16Q.42-.36 .33-.32Q.42-.14 .4 .03Q0 .12-.41 .02Z', { marks: [l('#b3142b', 'M.33-.32Q.2-.4 .12-.5M-.2-.12Q-.14-.34 0-.46M.32-.3Q.26-.14 .3-.02', 0.026)] }),
    p('#ffffff', ring(9, (_, i) => { const x = -0.4 + i * 0.1; return oval(x, 0.095 - x * x * 0.35, 0.088, 0.09); })),
    p('#ffffff', fluff(0.56, -0.14, 0.13)),
  ] },
  antlers: { name: 'Antlers', at: 'head', behind: true, parts: [
    l('#9c6b43', both('M.16 .1Q.2-.2 .4-.4Q.5-.5 .48-.66M.26-.18Q.16-.34 .2-.48M.36-.36Q.52-.36 .62-.5'), 0.09),
    p('#ff9ecb', both('M.4 .1Q.5-.06 .66-.06Q.62 .12 .44 .16Z')),
  ] },
  beanie: { name: 'Woolly hat', at: 'head', parts: [
    p('#fff3e2', fluff(0, -0.56, 0.14)),
    p('#2a9d8f', 'M-.43 .02Q-.46-.48 0-.5Q.46-.48 .43 .02Z', { marks: [l('#ffe0a3', 'M-.5-.2L-.4-.27L-.3-.2L-.2-.27L-.1-.2L0-.27L.1-.2L.2-.27L.3-.2L.4-.27L.5-.2', 0.04), l('#e76f51', 'M-.5-.11L.5-.11', 0.03)] }),
    p('#23867a', 'M-.46-.05Q0 .04 .46-.05Q.5 .1 .44 .13Q0 .22-.44 .13Q-.5 .1-.46-.05Z', { marks: [l('#1a665d', Array.from({ length: 11 }, (_, i) => `M${-0.4 + i * 0.08}-.05L${-0.4 + i * 0.08} .2`).join(''), 0.014)] }),
  ] },
  scarf: { name: 'Scarf', at: 'neck', parts: [
    p('#d62839', 'M.12 .06Q.3 .08 .32 .1L.42 .5L.2 .54Z', { marks: [l('#fff3e2', 'M.1 .3L.5 .24M.12 .42L.5 .36', 0.035)] }),
    l('#d62839', 'M.25 .52L.26 .58M.31 .51L.33 .57M.37 .5L.4 .56', 0.024),
    p('#ef3e4f', 'M-.5-.13Q0 .06 .5-.13Q.56 0 .5 .07Q0 .27-.5 .07Q-.56 0-.5-.13Z', { marks: [l('#fff3e2', 'M-.36-.16L-.4 .16M-.27-.13L-.3 .18M.06-.1L.08 .24M.15-.1L.18 .24', 0.03)] }),
  ] },
  earmuffs: { name: 'Earmuffs', at: 'head', parts: [
    l('#8d99ae', 'M-.5 .45Q-.6-.1 0-.1Q.6-.1 .5 .45', 0.05, { metal: true }),
    p('#9bd8ff', both(fluff(0.5, 0.48, 0.18, 10))),
  ] },
  holly: { name: 'Holly', at: 'side', parts: [
    p('#2f9e4f', both(shift('M0 0Q.05-.13 .13-.08Q.17-.19 .25-.1Q.34-.14 .42 0Q.34 .14 .25 .1Q.17 .19 .13 .08Q.05 .13 0 0Z', { turn: -0.35 })), { marks: [l('#1f7337', both('M0 0L.34-.125'), 0.018)] }),
    p('#e5263c', oval(-0.05, 0.03, 0.068) + oval(0.055, 0.045, 0.068) + oval(0.005, -0.06, 0.068)),
  ] },

  // ---------- Love ----------
  heartshades: { name: 'Heart glasses', at: 'face', parts: [
    l('#e5203a', 'M-.1-.03Q0-.08 .1-.03', 0.045),
    p('#e5203a', both(heart(0.25, 0, 0.215, 0.12))),
    p('#ff8fab', both(heart(0.25, 0, 0.145, 0.12)), { marks: [l('#ffd1dd', 'M-.36 .1L-.2-.14M.14 .1L.3-.14', 0.04)] }),
  ] },
  boppers: { name: 'Heart boppers', at: 'head', parts: [
    l('#ff8fab', 'M-.42 .12Q-.36-.06 0-.06Q.36-.06 .42 .12', 0.055),
    l('#c9ced9', both('M.2-.05Q.28-.1 .22-.16Q.16-.2 .24-.26Q.32-.3 .28-.4'), 0.026),
    p('#ff3d6e', both(heart(0.3, -0.52, 0.155, 0.15))),
  ] },
  halo: { name: 'Halo', at: 'head', parts: [
    l('#ffdf5e', oval(0, -0.3, 0.34, 0.1), 0.065, { metal: true }),
  ] },
  rose: { name: 'Rose', at: 'side', parts: [
    p('#3fae5a', oval(-0.22, 0.14, 0.13, 0.065, -0.5) + oval(0.2, 0.17, 0.13, 0.065, 0.6)),
    p('#d4143c', ring(5, a => oval(Math.cos(a + 0.3) * 0.11, Math.sin(a + 0.3) * 0.11, 0.115))),
    p('#f0325a', oval(0.02, 0.01, 0.125), { marks: [l('#a30f2b', 'M.02 .02C.06-.03-.03-.05-.04 .01C-.05 .09 .09 .09 .09 0C.09-.1-.08-.11-.09 0', 0.02)] }),
  ] },
  kiss: { name: 'Kiss', at: 'cheek', parts: [
    p('#e0115f', shift('M-.2 0Q-.09-.13-.04-.115Q0-.1 .04-.115Q.09-.13 .2 0Q.1-.02 .04-.025Q0-.01-.04-.025Q-.1-.02-.2 0Z', { turn: -0.3 }) + shift('M-.19 .02Q-.1 .015-.04 .012Q0 .03 .04 .012Q.1 .015 .19 .02Q.1 .13 0 .13Q-.1 .13-.19 .02Z', { turn: -0.3 })),
  ] },
  letter: { name: 'Love letter', at: 'beside', parts: [
    p('#fff3e2', 'M-.32-.2L.32-.2Q.35-.2 .35-.17L.35 .2Q.35 .23 .32 .23L-.32 .23Q-.35 .23-.35 .2L-.35-.17Q-.35-.2-.32-.2Z', { marks: [l('#e8c9a0', 'M-.34 .22L-.08 0M.34 .22L.08 0', 0.018)] }),
    p('#fffaf2', 'M-.33-.19L.33-.19L.04 .06Q0 .09-.04 .06Z'),
    p('#ff3d6e', heart(0, 0.045, 0.105)),
  ] },
};
export { ITEMS };

/** Each theme fills the shelf, and says what its party looks like. `tint` recolours the outline. */
export const THEMES = {
  party: { name: 'Party', items: ['partyhat', 'crown', 'starshades', 'bowtie', 'balloons', 'cupcake'], extras: [['confetti'], ['confetti', 'rainbow'], ['confetti', 'music'], ['sparkles', 'rainbow']] },
  cute: { name: 'Cute', items: ['cat', 'bunny', 'bow', 'flower', 'blush', 'sprout'], extras: [['petals'], ['bubbles'], ['sparkles'], ['petals', 'sparkles']] },
  cool: { name: 'Cool', items: ['shades', 'headphones', 'cap', 'chain', 'tophat', 'moustache'], extras: [['music'], ['music', 'rainbow'], ['sparkles', 'rainbow'], ['confetti']] },
  spooky: { name: 'Spooky', items: ['witch', 'horns', 'batwings', 'ghost', 'pumpkin', 'fangs'], extras: [['bats'], ['bats', 'sparkles']], tint: '#7a3ff2' },
  winter: { name: 'Winter', items: ['santa', 'antlers', 'beanie', 'scarf', 'earmuffs', 'holly'], extras: [['snow'], ['snow', 'sparkles']] },
  love: { name: 'Love', items: ['heartshades', 'boppers', 'halo', 'rose', 'kiss', 'letter'], extras: [['hearts'], ['hearts', 'petals'], ['hearts', 'sparkles']], tint: '#ff5d8f' },
};
