// Waits for Radarr, then adds a root folder and a few movies through the API.
const { BASE_URL, API_KEY } = process.env;

// The first titles share a search term so the "Existing Movies" section appears.
const MOVIES = [603, 604, 605, 27205, 155, 348];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, body) {
  const response = await fetch(`${BASE_URL}/api/v3/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Api-Key': API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`);
  }

  return response.json();
}

async function retry(label, attempts, action) {
  for (let i = 1; ; i++) {
    try {
      return await action();
    } catch (error) {
      console.log(`${label}: attempt ${i} of ${attempts} failed: ${error.message}`);

      if (i >= attempts) {
        throw error;
      }

      await sleep(5000);
    }
  }
}

const status = await retry('status', 36, () => api('system/status'));
console.log(`Radarr ${status.version}, authentication ${status.authentication}`);

const [profile] = await api('qualityprofile');
await retry('root folder', 3, () => api('rootfolder', { path: '/movies' }));

for (const tmdbId of MOVIES) {
  await retry(`movie ${tmdbId}`, 5, async () => {
    const movie = await api(`movie/lookup/tmdb?tmdbId=${tmdbId}`);

    await api('movie', {
      ...movie,
      qualityProfileId: profile.id,
      rootFolderPath: '/movies',
      monitored: false,
      addOptions: { searchForMovie: false },
    });

    console.log(`added ${movie.title}`);
  });
}

// Let the refresh tasks finish so the movie list does not change during the test.
for (let i = 0; i < 60; i++) {
  const commands = await api('command');

  if (!commands.some((c) => c.status === 'queued' || c.status === 'started')) {
    break;
  }

  await sleep(3000);
}

console.log(`library holds ${(await api('movie')).length} movies`);
