// Links to Naha-browser's home, its GitHub page. No tracking tags are added.

/** A page of the website (`/docs` is the help pages), tagged with the place that links to it. */
export const websiteUrl = (path: '/' | '/docs', place: 'side-panel' | 'settings' | 'about') =>
  `https://github.com/Naha1981/nanobrowser-scheduler${path === '/docs' ? '#readme' : ''}${place ? '' : ''}`;
