# 0009. Every view can hide its side panels

**Situation.** Work on a 3D model, a matrix or a thin-section picture needs the whole window, and
screens (and display scaling) differ a lot: in Architecture the Harris matrix was cut off by the
panels beside it. Fixing it one tab at a time would leave each tab with its own buttons and keys.

**Decision.** The panels around the main picture can be hidden and shown in every tab and module,
present and future, through one mechanism (`app/js/panels.js`) with the same buttons and keys
everywhere: key 1 left, key 2 right, key 0 all. Choices are remembered per tab. Anything larger than its
window scrolls instead of being cut off. New tabs get this by being built as a `.gallery` and registered
once (see DEVELOPMENT.md, "Panels"); a test fails when a gallery appears that is not covered.

**Consequences.** New modules cost one line for this; a view with an unusual shape must still provide
the same buttons and keys. The keys 0, 1 and 2 are reserved for panels and are ignored while typing.
