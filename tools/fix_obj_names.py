# SPDX-License-Identifier: GPL-3.0-or-later
# web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""Find (and optionally repair) models whose material or texture file cannot be found because of how the files are named.

    py tools\\fix_obj_names.py "N:\\K25-Photogrammetry\\2016-18\\TrenchF"           # report only
    py tools\\fix_obj_names.py "N:\\K25-Photogrammetry\\2016-18\\TrenchF" --fix     # also add the missing copies

For every .obj below the folder it reads, without loading the model, which material file the OBJ asks for
(`mtllib`), which texture each material asks for (`map_Kd`), and which files are really there. A name that
differs only in spaces / underscores / dashes / case ("21 22.mtl" asked for, "21_22.mtl" present) is reported as a
spelling mismatch. If a texture is not in the model's folder it is looked for in the folder above, in its
sibling folders and in any "textures" folder.

With --fix, NEW files are written next to the model so that the names asked for exist: a copy of the
material file under the name the OBJ asks for, and a copy of the texture under the name the material asks
for. Nothing is renamed, edited or deleted: original files are never changed. Files that would be copied
are only reported unless --fix is given. (The viewer already matches names that differ in spelling; this tool is for
other programs, e.g. ArcGIS, and for finding textures that sit somewhere else.)"""
import os, re, sys, shutil

IMG = re.compile(r"\.(jpe?g|png|webp|bmp|tiff?)$", re.I)

def norm(n):
    return re.sub(r"[\s_.\-]+", "", re.sub(r"\.[a-z0-9]+$", "", os.path.basename(n).lower()))

def find_like(name, files):
    """The file in `files` meant by `name`: same once case, separators and extension are ignored."""
    w = norm(name)
    hits = [f for f in files if norm(f) == w]
    return hits[0] if len(hits) == 1 else (sorted(hits)[0] if hits else None)

def mtllibs(obj):
    out = []
    with open(obj, "r", errors="replace") as f:
        for i, line in enumerate(f):
            if line.startswith("mtllib"):
                out.append(line[6:].strip())
            elif i > 5000 and out:            # mtllib is in the header
                break
            elif i > 200000:
                break
    return out

def maps(mtl):
    out = []
    with open(mtl, "r", errors="replace") as f:
        for line in f:
            s = line.strip()
            if s.lower().startswith("map_kd"):
                t = s[6:].strip().split()
                i = 0
                while i < len(t) - 1 and t[i].startswith("-"):
                    i += 1
                    while i < len(t) - 1 and re.fullmatch(r"-?[\d.]+(e-?\d+)?|on|off", t[i], re.I):
                        i += 1
                out.append(" ".join(t[i:]).strip('"'))
    return out

def search_texture(name, folder, root):
    """Look for an image like `name` beside the model, above it, in its sibling folders and in 'textures' folders."""
    near = [folder, os.path.dirname(folder)]
    for sib in (os.listdir(near[1]) if os.path.isdir(near[1]) else []):
        p = os.path.join(near[1], sib)
        if os.path.isdir(p):
            near.append(p)
    for d in near + [os.path.join(root, "textures"), os.path.join(root, "Textures")]:
        if not os.path.isdir(d):
            continue
        files = [f for f in os.listdir(d) if IMG.search(f)]
        hit = find_like(name, files)
        if hit:
            return os.path.join(d, hit)
    return None

def main(root, fix=False):
    if not os.path.isdir(root):
        print("Folder not found:", root); return
    n = bad = fixed = 0
    for dp, _, fs in os.walk(root):
        for f in sorted(fs):
            if not f.lower().endswith(".obj"):
                continue
            n += 1
            obj = os.path.join(dp, f)
            here = os.listdir(dp)
            issues, todo = [], []
            libs = mtllibs(obj)
            mtls = [x for x in here if x.lower().endswith(".mtl")]
            if not libs:
                if mtls:
                    issues.append(f"the OBJ names no material file (mtllib); there is {mtls[0]}")
                else:
                    issues.append("no material file at all: the model will be grey")
            for lib in libs:
                want = os.path.basename(lib.replace("\\", "/"))
                if want in here:
                    mtl = os.path.join(dp, want)
                else:
                    hit = find_like(want, mtls) or (mtls[0] if len(mtls) == 1 else None)
                    if not hit:
                        issues.append(f"material file '{want}' asked for, none like it in the folder"); continue
                    issues.append(f"material file '{want}' asked for, but the file is '{hit}' (spelling)")
                    mtl = os.path.join(dp, hit)
                    todo.append((mtl, os.path.join(dp, want)))
                for tex in maps(mtl):
                    twant = os.path.basename(tex.replace("\\", "/"))
                    if twant in here:
                        continue
                    hit = find_like(twant, [x for x in here if IMG.search(x)])
                    if hit:
                        issues.append(f"texture '{twant}' asked for, but the file is '{hit}' (spelling)")
                        todo.append((os.path.join(dp, hit), os.path.join(dp, twant)))
                        continue
                    far = search_texture(twant, dp, root)
                    if far:
                        issues.append(f"texture '{twant}' is not in the folder, but this looks like it: {far}")
                        todo.append((far, os.path.join(dp, twant)))
                    else:
                        issues.append(f"texture '{twant}' asked for, not found in the folder, above it or beside it")
            if not issues:
                continue
            bad += 1
            print(f"\n{os.path.relpath(obj, root)}")
            for i in issues:
                print("   -", i)
            for src, dst in todo:
                if os.path.exists(dst):
                    continue
                if fix:
                    shutil.copy2(src, dst); fixed += 1
                    print(f"   + wrote {os.path.basename(dst)} (copy of {os.path.basename(src)})")
                else:
                    print(f"   > would write {os.path.basename(dst)} (copy of {os.path.basename(src)})")
    print(f"\n{n} model(s) checked, {bad} with a name or file problem" + (f", {fixed} file(s) written" if fix else (". Run again with --fix to add the missing copies." if bad else ".")))

if __name__ == "__main__":
    a = [x for x in sys.argv[1:] if not x.startswith("--")]
    if not a:
        print(__doc__); sys.exit(1)
    main(a[0], "--fix" in sys.argv)
