const repo = 'Supr-Design/Flux';
const get = async (url: string) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
};
const day = (date: string) => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const plural = (count: number) => `${count} ${count === 1 ? 'commit' : 'commits'}`;

/** Shows which commit this page was built from. Opening the panel compares it with npm and main. */
export function showBuildInfo(panel: HTMLDetailsElement, build = __FLUX_BUILD__) {
  const part = (name: string) => panel.querySelector<HTMLElement>(`[data-build="${name}"]`)!;
  const link = (sha: string) => {
    const a = document.createElement('a');
    a.href = `https://github.com/${repo}/commit/${sha}`;
    a.textContent = sha.slice(0, 7);
    return a;
  };
  part('sha').textContent = build.sha.slice(0, 7) || 'unknown';
  part('message').textContent = build.message + (build.dirty ? ' (with uncommitted changes)' : '');
  if (build.sha) part('site').replaceChildren(link(build.sha), ` ${build.message} · ${day(build.date)}`);

  const compareNpm = async () => {
    const { version } = await get('https://registry.npmjs.org/@supr-design%2fflux-player/latest');
    const a = document.createElement('a');
    a.href = `https://www.npmjs.com/package/@supr-design/flux-player/v/${version}`;
    a.textContent = version;
    const ahead = version !== build.version ? `this site was built from ${build.version}`
      : build.ahead === null ? ''
        : build.ahead ? `this site has ${plural(build.ahead)} that npm doesn't` : 'same commit as this site';
    part('npm').replaceChildren(a, ahead && ` · ${ahead}`);
  };
  const compareMain = async () => {
    const { sha, commit } = await get(`https://api.github.com/repos/${repo}/commits/main`);
    const message = commit.message.split('\n')[0];
    part('main').replaceChildren(link(sha), ` ${message} · ${day(commit.committer.date)} · `
      + (sha === build.sha ? 'same commit as this site' : 'different from this site'));
  };
  let checking = false;
  panel.addEventListener('toggle', async () => {
    if (!panel.open || checking) return;
    checking = true;
    const results = await Promise.allSettled([compareNpm(), compareMain()]);
    (['npm', 'main'] as const).forEach((name, i) => {
      if (results[i].status === 'rejected') part(name).textContent = 'Couldn\'t check. Close and reopen to try again.';
    });
    checking = results.every(result => result.status === 'fulfilled');
  });
}
