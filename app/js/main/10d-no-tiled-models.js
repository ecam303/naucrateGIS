// ============================================================================================================
// Tiled 3D models (3D Tiles) are not part of this release; they are planned for a later one.
//
// The program's other parts ask about tiled models in a few places (the frame loop, Contents, picking, cuts,
// pop-ups). In this release there are none, so each of those questions gets the answer "none" here. When tiled
// models arrive, this file is replaced by the part that draws them. (Put in place by tools/make_vanilla.py.)
// ============================================================================================================
function syncIkModels() {}                       // each frame: nothing to choose tiles for
function restoreIkModels() {}                    // a project opened: nothing to read again
function ikModelsOf() { return []; }             // the tiled models of a trench
function ikModelTrenches() { return []; }        // the trenches that have tiled models
function setIkModelVisible() {}
function ikModelBox() { return null; }
function ikModelRow() { return document.createElement('div'); }
function ikModelPickables() { return []; }       // meshes for picking
function ikModelOfHit() { return null; }
function showIkModelPopup() {}
function ikModelsToCut() { return []; }
function recutIkModel() {}
function ikModelsWithKey() { return []; }
function setIkTint() {}
