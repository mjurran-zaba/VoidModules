// Always meticulous in everyhthing to minimize the case
// Be honest in everything
// Be meticulous in everything
// Dont replace or delete code, coment and explain what and why, the write your change below

/**
 * Spotify Decoupled Provider for VoidModules (VoidTune)
 * Metadata candidate using internal searchTracks. getCanvas is a safe no-result
 * placeholder for existing capability compatibility, not implemented video support.
 * Operates on lightweight QuickJS without heavy KMP runtimes.
 */

const TOKEN_ENDPOINT = 'https://open.spotify.com/get_access_token?reason=transport&productType=web_player';
const GQL_ENDPOINT = 'https://api-partner.spotify.com/pathfinder/v2/query';
const SEARCH_HASH = '1d120a8d795b5424cf3b5eb49704040e3ff4db0fa53f533a04cffc165d6666cf';
const WEB_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

let cachedToken = null;
let tokenExpiresAt = 0;
let cachedCredential = null;

function setting(context, key) {
  const value = context?.settings?.[key]?.value ?? context?.settings?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

async function getAccessToken(context) {
  const now = Date.now();
  const spDc = setting(context, 'spDc');
  if (spDc !== cachedCredential) {
    cachedToken = null;
    tokenExpiresAt = 0;
    cachedCredential = spDc;
  }
  if (cachedToken && now < tokenExpiresAt - 60000) {
    return cachedToken;
  }

  const headers = {
    'User-Agent': WEB_USER_AGENT,
    'Accept': 'application/json',
  };

  if (spDc) {
    headers['Cookie'] = `sp_dc=${spDc}`;
  }

  try {
    const response = await fetch(TOKEN_ENDPOINT, { headers });
    if (response.ok) {
      const data = await response.json();
      if (data?.accessToken) {
        cachedToken = data.accessToken;
        tokenExpiresAt = data.accessTokenExpirationTimestampMs || (now + 3600000);
        return cachedToken;
      }
    }
  } catch (_) {}

  return null;
}

async function searchTracks(query, limit = 10, context = null) {
  const token = await getAccessToken(context);
  if (!token) {
    return { tracks: [] };
  }

  const variables = {
    searchTerm: query,
    offset: 0,
    limit: Math.min(limit, 20),
    numberOfTopResults: 5,
    includeAudiobooks: false,
    includeArtistHasConcertsField: false,
    includePreReleases: false,
    includeLocalConcertsField: false,
    includeAuthors: false,
  };

  const extensions = {
    persistedQuery: {
      version: 1,
      sha256Hash: SEARCH_HASH,
    },
  };

  try {
    const response = await fetch(GQL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json;charset=UTF-8',
        'App-Platform': 'WebPlayer',
        'User-Agent': WEB_USER_AGENT,
      },
      body: JSON.stringify({
        variables,
        operationName: 'searchDesktop',
        extensions,
      }),
    });

    if (!response.ok) {
      if (response.status === 401) { cachedToken = null; tokenExpiresAt = 0; }
      return { tracks: [] };
    }
    const root = await response.json();
    const items = root?.data?.searchV2?.tracksV2?.items || [];

    const tracks = items.map(wrapper => {
      const data = wrapper?.item?.data;
      if (!data) return null;
      const uri = wrapper?.item?._uri || data.uri || `spotify:track:${data.id}`;
      const artists = (data.artists?.items || []).map(a => a?.profile?.name).filter(Boolean);
      const sources = data.albumOfTrack?.coverArt?.sources || [];
      const thumbnail = sources[0]?.url || null;

      return {
        id: uri.replace('spotify:track:', ''),
        title: data.name || '',
        artists: artists.length > 0 ? artists : ['Unknown'],
        album: data.albumOfTrack?.name || null,
        durationSeconds: Math.round((data.trackDuration?.totalMilliseconds || 0) / 1000),
        explicit: data.contentRating?.label === 'EXPLICIT',
        thumbnailUrl: thumbnail,
      };
    }).filter(Boolean);

    return { tracks };
  } catch (_) {
    return { tracks: [] };
  }
}

function identity(value) {
  return typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
}

async function getTrackMetadata(song, context = null) {
  if (!song || !identity(song.title)) return null;
  const artist = Array.isArray(song.artists) && song.artists.length ? song.artists[0] : song.artist;
  if (!identity(artist)) return null;
  const result = await searchTracks(`${song.title} ${artist}`, 1, context);
  const first = result?.tracks?.[0];
  // Fail closed rather than replace metadata with an unrelated first hit.
  if (!first || identity(first.title) !== identity(song.title) ||
      !first.artists.some(value => identity(value) === identity(artist))) return null;
  return { title:first.title, artists:first.artists, album:first.album,
    artworkUrl:first.thumbnailUrl, explicit:first.explicit };
}

async function getCanvas(song, context = null) {
  // The previous implementation returned staticImage only, which the host rejects.
  // No real Canvas transport/auth has been verified yet. Preserve the capability
  // for existing installations, but return a clean miss without useless requests.
  return null;
}

// [AUDIT-FIX 2026-11-26]: ModulePackageReader strictly enforces that provider.js exported
// functions match manifest.json capabilities (actual.length === metadata.capabilities.length).
// Manifest declares ['getTrackMetadata', 'getCanvas']. Exporting searchTracks caused
// TypeError: Provider capability mismatch (QuickJsException at stage=PROVIDER; failure=EXECUTION).
// searchTracks remains available internally for getTrackMetadata and getCanvas, but is omitted from module.exports.
/*
module.exports = {
  searchTracks,
  getTrackMetadata,
  getCanvas,
};
*/
module.exports = {
  getTrackMetadata,
  getCanvas,
};
