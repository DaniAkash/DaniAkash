/** URL slug for an app's story route, e.g. "Google Rust Style Guide" -> "google-rust-style-guide". */
export const slugify = (value: string) =>
  value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const appSlug = (app: { name: string; slug?: string | undefined }) =>
  app.slug ?? slugify(app.name);

export const appHref = (app: { name: string; slug?: string | undefined }) =>
  `/app/${appSlug(app)}/`;
