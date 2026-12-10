// The home page is the POS screen. (A redirect("/pos") here triggers a noisy
// "Could not validate `instant`" error in `next dev` with Partial Prefetching on.)
export { default } from "./pos/page";
