/** Where new versions of Dive come from. */
export const RELEASES = 'Celaris-dev1/ArgoDive/releases';
export const NEWEST = `https://api.github.com/repos/${RELEASES}?per_page=1`;

export interface Release {
  tag_name?: string;
  assets?: { name: string; browser_download_url: string }[];
}

/** The first of the listed releases, when it is newer than `version`. */
export function newer(listed: Release[], version: string): Release | undefined {
  const [latest] = listed;
  return latest?.tag_name && latest.tag_name.localeCompare(`v${version}`, 'en', { numeric: true }) > 0 ? latest : undefined;
}
