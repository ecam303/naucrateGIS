# 0011 Reconstructions are recipes, not meshes

**Context.** An architectural reconstruction is an interpretation. It has to be easy to change (a wall
made taller, a door moved), explainable (what is preserved and what is invented, and on what evidence) and
safe for the excavation record (decision 0003: originals are never overwritten).

**Decision.**
- A reconstruction is stored in the project as a **recipe** (`project.architecture.builds`): name, trench,
  phase, evidence, and a list of elements with plain numbers. Walls come from segments painted on the End of
  Season model: the plan direction (principal axis), width and length of the painted triangles, the base z
  and the top of what is preserved. Heights are **measured from the wall base** (3 m = 1 m preserved + 2 m added).
- The meshes are rebuilt from the recipe whenever they are shown (Architecture viewer, site view) or exported (OBJ).
- Openings (door, window, niche) are made **without boolean operations**: the wall box is split into plain boxes
  (pieces between openings, below a window, a lintel above, a thinner back plate for a niche). Every piece is a closed
  box, so volumes are exact and the OBJ is always sound.
- Preserved and reconstructed parts are separate meshes with different colours (the cut is at the top of the preserved
  part), so the evidence is visible in every view and export.

**Consequences.** Nothing is baked: a recipe stays small, can be edited at any time, and can be shared. Shapes other than
boxes (arches, curved walls, gables on walls) need new element types rather than mesh editing. Roofs are flat slabs or a
simple gable prism for now. GLB export is not included yet (OBJ + MTL only).


## Addendum: layers, parts, GLB
Walls may carry `layers` [{material,h}] (last has no h). Parts are `{type:'part', part, x,y,z,rot,scale,params}` generated procedurally; user-supplied part models (OBJ/GLB) will be added as a part source later. GLB export wraps the group in a -90° X rotation because glTF is Y-up.
