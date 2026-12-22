// What each app accepts. Sources: core.telegram.org/stickers, github.com/WhatsApp/stickers,
// support.discord.com (custom emojis), slack.com/help (add custom emoji).
const KB = 1024;

/**
 * side      longest side in pixels; with square, both sides
 * still     the kind of file for still pictures, and its size limit
 * moving    the same for moving ones, and the most pictures they may have
 * fits      what to say once the file is ready, and fitsStill if a still one needs other words
 */
export const TARGETS = {
  telegram: { fits: 'Fits Telegram’s rules.', thing: 'sticker', side: 512, square: false, still: { as: 'png', max: 512 * KB }, moving: { as: 'webm', max: 256 * KB } },
  'telegram-emoji': { fits: 'Fits Telegram’s emoji rules.', thing: 'emoji', side: 100, square: true, still: { as: 'png', max: 512 * KB }, moving: { as: 'webm', max: 256 * KB } },
  whatsapp: { fits: 'Fits WhatsApp’s rules.', thing: 'sticker', side: 512, square: true, still: { as: 'webp', max: 100 * KB }, moving: { as: 'webp', max: 500 * KB } },
  // Discord allows 256 KB. Slack allows 128 KB and 50 frames, so a file made for Slack suits both.
  emoji: { fits: 'Fits Discord’s and Slack’s limits.', thing: 'emoji', side: 128, square: true, still: { as: 'png', max: 128 * KB }, moving: { as: 'gif', max: 128 * KB, frames: 50 } },
  // Not tied to one app. Discord takes 10 MB without Nitro, the tightest of the usual places.
  gif: { fits: 'Ready to share.', fitsStill: 'Pick a movement to bring it to life.', thing: 'GIF', side: 512, square: false, still: { as: 'gif', max: 8192 * KB }, moving: { as: 'gif', max: 8192 * KB } },
};
