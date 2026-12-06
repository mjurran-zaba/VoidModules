/** BetterLyrics artwork adapter. Candidate: device verification pending.
 * Album motion artwork is not necessarily a track-specific Spotify Canvas.
 * Adapted from the API contract used by VoidTune's ArchiveTuneCanvas.
 */
const API = 'https://artwork.boidu.dev/';
function identity(value) {
  return typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
}
function secureUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  // Reject credentials, whitespace and non-HTTPS schemes before host validation.
  if (!/^https:\/\/[^\s/@?#]+(?:[/?#][^\s]*)?$/.test(value)) return null;
  return value;
}
async function getCanvas(song, context) {
  if (!song || !identity(song.title)) return null;
  const artists = Array.isArray(song.artists) ? song.artists : [song.artist];
  const artist = artists.find(value => identity(value));
  if (!artist) return null;
  const params = new URLSearchParams();
  params.append('s', song.title.trim());
  params.append('a', artist.trim());
  const rawStorefront = context?.settings?.storefront?.value ?? context?.settings?.storefront;
  const storefront = typeof rawStorefront === 'string' ? rawStorefront.trim().toLowerCase() : 'us';
  if (!/^[a-z]{2}$/.test(storefront)) return null;
  params.append('storefront', storefront);
  try {
    const response = await fetch(API + '?' + params.toString(), {headers:{Accept:'application/json','User-Agent':'VoidModules-BetterLyricsCanvas/0.1.0 (https://github.com/mjurran-zaba/VoidModules)'}});
    if (!response.ok) return null;
    const item = await response.json();
    if (!item || identity(item.name) !== identity(song.title) || identity(item.artist) !== identity(artist)) return null;
    const result = {title:item.name,artist:item.artist,
      videoUrl:secureUrl(item.videoUrl),videoUrlVertical:secureUrl(item.videoUrlVertical),
      animated:secureUrl(item.animated),animatedVertical:secureUrl(item.animatedVertical),
      staticImage:secureUrl(item.static)};
    if (![result.videoUrl,result.videoUrlVertical,result.animated,result.animatedVertical].some(Boolean)) return null;
    return result;
  } catch (_) { return null; }
}
module.exports = {getCanvas};
