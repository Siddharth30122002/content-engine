// No static template assets to copy — the renderer generates full slide
// HTML server-side via React SSR (see src/design/renderSlide.tsx), so there
// is nothing outside compiled JS for the build to ship. Kept as a no-op
// entry point (rather than removing it from package.json's build script) so
// a future asset (e.g. a self-hosted font file) has an obvious place to add
// a copy step.
