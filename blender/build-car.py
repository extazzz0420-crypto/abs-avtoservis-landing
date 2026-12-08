"""
ABS-Автосервис — flagship site.
Procedural premium D-class sedan + studio scene. 100% original geometry,
no downloaded assets, no external textures.

Run:
  blender --background --factory-startup --python blender/build-car.py -- --test
  blender --background --factory-startup --python blender/build-car.py -- --final
"""
import bpy, bmesh, math, os, sys, json
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
STAGE = "test"
if "--final" in ARGS:
    STAGE = "final"
QUICK = STAGE == "test"

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                      # worktree root
OUT_IMG = os.path.join(ROOT, "assets", "img", "car")
OUT_GLB = os.path.join(ROOT, "assets", "3d", "abs-car.glb")
BLEND = os.path.join(HERE, "abs-car.blend")
os.makedirs(OUT_IMG, exist_ok=True)
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)

TAU = math.pi * 2.0
RAD = math.radians


# ----------------------------------------------------------------------------
# utilities
# ----------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def col(name):
    c = bpy.data.collections.get(name)
    if c is None:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def link(obj, collection):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    collection.objects.link(obj)


def mesh_obj(name, verts, faces, collection, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    collection.objects.link(ob)
    return ob


def apply_modifier(ob, mod):
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    ob.select_set(False)


def add_subsurf(ob, levels=2, render=None):
    m = ob.modifiers.new("subsurf", "SUBSURF")
    m.levels = levels
    m.render_levels = render if render is not None else levels
    return m


def edge_split(ob, angle=38.0):
    m = ob.modifiers.new("edgesplit", "EDGE_SPLIT")
    m.split_angle = RAD(angle)
    return m


def make_mat(name, base, metallic=0.0, rough=0.45, **kw):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = rough
    for k, v in kw.items():
        if k in bsdf.inputs:
            bsdf.inputs[k].default_value = v
    return m


def set_socket(bsdf, names, value):
    for n in names:
        if n in bsdf.inputs:
            bsdf.inputs[n].default_value = value
            return True
    return False


def make_mat_ext(name, base, metallic=0.0, rough=0.45, coat=0.0, coat_rough=0.03,
                 transmission=0.0, ior=1.5, emission=None, emit_strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*base, 1.0)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    set_socket(b, ["IOR"], ior)
    if coat:
        set_socket(b, ["Coat Weight", "Clearcoat"], coat)
        set_socket(b, ["Coat Roughness", "Clearcoat Roughness"], coat_rough)
    if transmission:
        set_socket(b, ["Transmission Weight", "Transmission"], transmission)
    if emission:
        set_socket(b, ["Emission Color", "Emission"], (*emission, 1.0))
        set_socket(b, ["Emission Strength"], emit_strength)
    return m


# ----------------------------------------------------------------------------
# Catmull-Rom helpers
# ----------------------------------------------------------------------------
def catmull(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return (
        0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t +
               (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
               (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t +
               (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
               (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
    )


def sample_curve(pts, n):
    """Catmull-Rom sample of a 2D polyline with n points."""
    ext = [pts[0]] + list(pts) + [pts[-1]]
    segs = len(pts) - 1
    out = []
    for i in range(n):
        u = i / (n - 1) * segs
        k = min(int(u), segs - 1)
        t = u - k
        out.append(catmull(ext[k], ext[k + 1], ext[k + 2], ext[k + 3], t))
    return out


# ----------------------------------------------------------------------------
# car body definition
# ----------------------------------------------------------------------------
# (x, z_bot, z_top, z_shoulder, half_width, half_width_top)
STATIONS = [
    # x,     z_bot, z_top, z_shoulder, half_width, half_width_top
    (2.350, 0.455, 0.700, 0.570, 0.240, 0.190),
    (2.338, 0.410, 0.790, 0.595, 0.500, 0.400),
    (2.318, 0.360, 0.845, 0.615, 0.690, 0.580),
    (2.280, 0.334, 0.874, 0.632, 0.800, 0.700),
    (2.230, 0.314, 0.898, 0.672, 0.870, 0.780),
    (2.140, 0.306, 0.910, 0.700, 0.905, 0.845),
    (2.000, 0.300, 0.925, 0.730, 0.922, 0.880),
    (1.800, 0.296, 0.941, 0.755, 0.925, 0.895),
    (1.600, 0.293, 0.955, 0.770, 0.925, 0.900),
    (1.450, 0.290, 0.963, 0.780, 0.925, 0.900),
    (1.200, 0.290, 0.972, 0.800, 0.925, 0.892),
    (1.060, 0.290, 0.978, 0.812, 0.923, 0.870),
    (0.980, 0.290, 1.012, 0.820, 0.921, 0.850),
    (0.860, 0.290, 1.092, 0.832, 0.918, 0.824),
    (0.700, 0.290, 1.208, 0.848, 0.913, 0.788),
    (0.520, 0.290, 1.322, 0.865, 0.906, 0.738),
    (0.360, 0.292, 1.406, 0.882, 0.900, 0.700),
    (0.260, 0.294, 1.448, 0.895, 0.897, 0.682),
    (0.000, 0.300, 1.452, 0.920, 0.897, 0.674),
    (-0.400, 0.300, 1.450, 0.945, 0.900, 0.674),
    (-0.800, 0.300, 1.446, 0.960, 0.903, 0.680),
    (-0.930, 0.300, 1.440, 0.965, 0.904, 0.688),
    (-1.150, 0.300, 1.360, 0.970, 0.903, 0.722),
    (-1.350, 0.300, 1.270, 0.972, 0.901, 0.764),
    (-1.550, 0.302, 1.170, 0.970, 0.899, 0.800),
    (-1.700, 0.304, 1.092, 0.966, 0.897, 0.818),
    (-1.900, 0.308, 1.064, 0.960, 0.895, 0.828),
    (-2.100, 0.314, 1.052, 0.950, 0.888, 0.828),
    (-2.230, 0.320, 1.036, 0.935, 0.870, 0.805),
    (-2.320, 0.330, 0.992, 0.900, 0.812, 0.742),
    (-2.338, 0.360, 0.960, 0.870, 0.560, 0.480),
    (-2.350, 0.410, 0.900, 0.800, 0.280, 0.220),
]

WHEELBASE_FRONT = 1.450
WHEELBASE_REAR = -1.420
WHEEL_R = 0.360          # R18 -> 0.72 m diameter
WHEEL_Z = WHEEL_R
WHEEL_Y = 0.795          # track 1.60 m
ARCH_R = 0.448


def station_params(x):
    xs = [s[0] for s in STATIONS]
    x = min(max(x, xs[-1]), xs[0])
    for i in range(len(STATIONS) - 1):
        a, b = STATIONS[i], STATIONS[i + 1]
        if a[0] >= x >= b[0]:
            t = (a[0] - x) / (a[0] - b[0])
            t = t * t * (3 - 2 * t)  # smoothstep
            return [a[j] + (b[j] - a[j]) * t for j in range(1, 6)]
    return list(STATIONS[-1][1:])


def _quad_bezier(a, b, c, t):
    u = 1 - t
    return (u * u * a[0] + 2 * u * t * b[0] + t * t * c[0],
            u * u * a[1] + 2 * u * t * b[1] + t * t * c[1])


def round_poly(pts, frac=0.10, arc_pts=3):
    """Polyline with quadratic-bezier fillets at every interior corner."""
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        p, c, n = pts[i - 1], pts[i], pts[i + 1]
        l1 = math.dist(p, c)
        l2 = math.dist(c, n)
        d = min(l1, l2) * frac
        if d < 1e-6:
            out.append(c)
            continue
        a = (c[0] + (p[0] - c[0]) / l1 * d, c[1] + (p[1] - c[1]) / l1 * d)
        b = (c[0] + (n[0] - c[0]) / l2 * d, c[1] + (n[1] - c[1]) / l2 * d)
        out.append(a)
        for k in range(1, arc_pts):
            out.append(_quad_bezier(a, c, b, k / arc_pts))
        out.append(b)
    out.append(pts[-1])
    return out


def half_profile(z_bot, z_top, z_sh, w, w_top, n=None):
    """Half cross-section bottom-centre -> top-centre as (y, z).
    Built from a filleted polygon: near-vertical flanks, a shoulder crease at
    the belt line, tumblehome above it and a flat crown on the roof."""
    z0, z1, z2 = z_bot, z_sh, z_top
    h1 = max(z1 - z0, 1e-3)
    h2 = max(z2 - z1, 1e-3)
    pts = [
        (0.0, z0),
        (0.70 * w, z0),
        (0.90 * w, z0 + 0.20 * h1),
        (0.980 * w, z1 - 0.16 * h1),
        (w, z1 - 0.035 * h1),
        (0.988 * w, z1 + 0.030 * h2),
        (1.030 * w_top, z1 + 0.44 * h2),
        (0.995 * w_top, z2 - 0.075 * h2),
        (0.52 * w_top, z2 - 0.006 * h2),
        (0.0, z2),
    ]
    pts = round_poly(pts, 0.11, 3)
    pts[0] = (0.0, z0)
    pts[-1] = (0.0, z2)
    return pts


def loft_body(nx=48, nring=15):
    xs = [s[0] for s in STATIONS]
    x0, x1 = xs[0], xs[-1]
    stations = []
    for i in range(nx):
        t = i / (nx - 1)
        x = x0 + (x1 - x0) * t
        p = station_params(x)
        stations.append((x, p))

    verts, faces = [], []
    ring_n = None
    for x, (z_bot, z_top, z_sh, w, w_top) in stations:
        hp = half_profile(z_bot, z_top, z_sh, w, w_top, nring)
        ring = [(y, z) for (y, z) in hp]                    # left side bottom->top
        ring += [(-y, z) for (y, z) in reversed(hp[1:-1])]  # right side top->bottom
        ring = ring[:-1] if abs(ring[-1][0]) < 1e-9 else ring
        ring_n = len(ring)
        for (y, z) in ring:
            verts.append((x, y, z))

    for s in range(len(stations) - 1):
        a, b = s * ring_n, (s + 1) * ring_n
        for i in range(ring_n):
            j = (i + 1) % ring_n
            faces.append((a + i, a + j, b + j, b + i))
    # caps
    faces.append(tuple(range(ring_n - 1, -1, -1)))
    last = (len(stations) - 1) * ring_n
    faces.append(tuple(last + i for i in range(ring_n)))
    return verts, faces


# ----------------------------------------------------------------------------
# scene build
# ----------------------------------------------------------------------------
def build_body(car):
    verts, faces = loft_body()
    ob = mesh_obj("Body", verts, faces, car)
    paint = make_mat_ext("Paint_Graphite", (0.042, 0.050, 0.062), metallic=0.85,
                         rough=0.26, coat=1.0, coat_rough=0.02)
    dark = make_mat_ext("Trim_Dark", (0.010, 0.011, 0.013), metallic=0.0, rough=0.42)
    ob.data.materials.append(paint)
    ob.data.materials.append(dark)
    add_subsurf(ob, 2, 2)
    apply_modifier(ob, ob.modifiers["subsurf"])
    # make sure the skin normals face outwards (all cast details rely on them)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    ob.select_set(False)

    # wheel arch cut-outs (one boolean, material index 1 -> dark wells)
    cutter_verts, cutter_faces = [], []
    for xc, ys in ((WHEELBASE_FRONT, 1), (WHEELBASE_REAR, 1),
                   (WHEELBASE_FRONT, -1), (WHEELBASE_REAR, -1)):
        seg = 40
        base = len(cutter_verts)
        y_in, y_out = ys * 0.42, ys * 1.12
        for k, yy in enumerate((y_in, y_out)):
            for i in range(seg):
                ang = TAU * i / seg
                cutter_verts.append((xc + ARCH_R * math.cos(ang),
                                     yy,
                                     WHEEL_Z + ARCH_R * math.sin(ang)))
        for i in range(seg):
            j = (i + 1) % seg
            cutter_faces.append((base + i, base + j, base + seg + j, base + seg + i))
        cutter_faces.append(tuple(base + i for i in range(seg)))
        cutter_faces.append(tuple(base + seg + i for i in range(seg - 1, -1, -1)))
    cut = mesh_obj("arch_cutter", cutter_verts, cutter_faces, car, smooth=False)
    bpy.context.view_layer.objects.active = ob
    m = ob.modifiers.new("arches", "BOOLEAN")
    m.operation = "DIFFERENCE"
    m.solver = "EXACT"
    m.object = cut
    apply_modifier(ob, m)
    # dark well material on the freshly cut arch surfaces
    me = ob.data
    for poly in me.polygons:
        c = poly.center
        if abs(c.y) < 0.44:
            continue
        for xc in (WHEELBASE_FRONT, WHEELBASE_REAR):
            if math.hypot(c.x - xc, c.z - WHEEL_Z) < ARCH_R * 1.03:
                poly.material_index = 1
                break
    bpy.data.objects.remove(cut, do_unlink=True)

    edge_split(ob, 55)
    return ob


def lathe(name, profile, segments, collection, axis="Y"):
    """Revolve a list of (radius, offset_along_axis) around Y at origin."""
    verts, faces = [], []
    n = len(profile)
    for i in range(segments):
        a = TAU * i / segments
        ca, sa = math.cos(a), math.sin(a)
        for (r, off) in profile:
            verts.append((r * ca, off, r * sa))
    for i in range(segments):
        i2 = (i + 1) % segments
        for k in range(n - 1):
            a0 = i * n + k
            a1 = i * n + k + 1
            b0 = i2 * n + k
            b1 = i2 * n + k + 1
            faces.append((a0, b0, b1, a1))
    # caps if profile ends on axis-ish
    for k, rev in ((0, False), (n - 1, True)):
        r, _ = profile[k]
        if r < 1e-5:
            continue
    return mesh_obj(name, verts, faces, collection)


def build_wheel(name, car, side):
    """side = +1 left, -1 right. Built at origin, rotated into place later."""
    objs = []
    rubber = make_mat_ext("Tyre_Rubber", (0.012, 0.012, 0.013), rough=0.72,
                          coat=0.0)
    rimmat = make_mat_ext("Rim_Alu", (0.62, 0.63, 0.64), metallic=1.0, rough=0.20,
                          coat=0.4, coat_rough=0.05)
    steel = make_mat_ext("Brake_Steel", (0.30, 0.31, 0.32), metallic=1.0, rough=0.38)
    red = make_mat_ext("Caliper_Red", (0.62, 0.014, 0.016), metallic=0.25, rough=0.28,
                       coat=0.8, coat_rough=0.05)
    dark = make_mat_ext("Wheel_Dark", (0.02, 0.02, 0.022), metallic=0.2, rough=0.5)

    half_w = 0.125
    # tyre: outer profile (radius, y)
    tp = []
    seg = 26
    for i in range(seg + 1):
        a = math.pi * i / seg  # 0..pi  from inner bead to outer bead
        # sidewall: radius from bead 0.232 to 0.345 with rounded shoulders
        r = 0.229 + (WHEEL_R - 0.229) * max(0.0, math.sin(a)) ** 0.62
        y = -half_w * math.cos(a)
        tp.append((r, y))
    tp_r = [(r * 0.9995, y) for r, y in tp]
    tyre = lathe(name + "_tyre", tp_r, 64, car)
    tyre.data.materials.append(rubber)
    for p in tyre.data.polygons:
        p.use_smooth = True
    edge_split(tyre, 50)
    objs.append(tyre)

    # rim barrel
    barrel = lathe(name + "_barrel",
                   [(0.229, -half_w * 0.80), (0.236, -half_w * 0.68),
                    (0.236, half_w * 0.54), (0.228, half_w * 0.72),
                    (0.196, half_w * 0.76)],
                   64, car)
    barrel.data.materials.append(rimmat)
    edge_split(barrel, 40)
    objs.append(barrel)

    # spoke face — 5 twin spokes
    sv, sf = [], []
    for s in range(5):
        a = TAU * s / 5 + RAD(18)
        base = len(sv)
        w0, w1 = 0.055, 0.030
        r0, r1 = 0.072, 0.229
        y0 = half_w * 0.70
        y1 = half_w * 0.80
        pts = []
        for (r, wd, yy) in ((r0, w0, y0), (r1, w1, y1)):
            for sg in (-1, 1):
                ang = a + sg * wd / max(r, 0.02)
                pts.append((r * math.cos(ang), yy, r * math.sin(ang)))
        # pts: inner(-w), inner(+w), outer(-w), outer(+w)
        sv.extend(pts)
        sf.append((base + 0, base + 1, base + 3, base + 2))
        # side walls to give thickness
    spokes = mesh_obj(name + "_spokes", sv, sf, car, smooth=False)
    spokes.data.materials.append(rimmat)
    sm = spokes.modifiers.new("sol", "SOLIDIFY")
    sm.thickness = 0.022
    sm.offset = 0.0
    bm = spokes.modifiers.new("bev", "BEVEL")
    bm.width = 0.006
    bm.segments = 2
    apply_modifier(spokes, sm)
    apply_modifier(spokes, bm)
    objs.append(spokes)

    hub = lathe(name + "_hub",
                [(0.0, half_w * 0.86), (0.048, half_w * 0.84),
                 (0.062, half_w * 0.80), (0.075, half_w * 0.74)],
                40, car)
    hub.data.materials.append(rimmat)
    objs.append(hub)

    disc = lathe(name + "_disc",
                 [(0.05, half_w * 0.10), (0.175, half_w * 0.12),
                  (0.178, half_w * 0.30), (0.05, half_w * 0.31)], 48, car)
    disc.data.materials.append(steel)
    objs.append(disc)

    # caliper: arc segment box
    cv, cf = [], []
    a0, a1 = RAD(118), RAD(168)
    ncal = 8
    for i in range(ncal + 1):
        a = a0 + (a1 - a0) * i / ncal
        for (r, yy) in ((0.135, half_w * 0.16), (0.205, half_w * 0.16),
                        (0.205, half_w * 0.34), (0.135, half_w * 0.34)):
            cv.append((r * math.cos(a), yy, r * math.sin(a)))
    for i in range(ncal):
        b0, b1 = i * 4, (i + 1) * 4
        for k in range(4):
            k2 = (k + 1) % 4
            cf.append((b0 + k, b1 + k, b1 + k2, b0 + k2))
    cf.append((0, 1, 2, 3))
    cf.append((ncal * 4, ncal * 4 + 1, ncal * 4 + 2, ncal * 4 + 3))
    cal = mesh_obj(name + "_caliper", cv, cf, car)
    cal.data.materials.append(red)
    cb = cal.modifiers.new("bev", "BEVEL")
    cb.width = 0.012
    cb.segments = 2
    apply_modifier(cal, cb)
    objs.append(cal)

    # join into a single mesh with per-face materials
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    wheel = bpy.context.object
    wheel.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return wheel


def place_wheel(ob, x, side):
    ob.location = (x, side * WHEEL_Y, WHEEL_Z)
    if side < 0:
        ob.scale = (1, -1, 1)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        ob.select_set(False)


# ----------------------------------------------------------------------------
# BVH surface utilities
# ----------------------------------------------------------------------------
class Surf:
    def __init__(self, ob):
        dg = bpy.context.evaluated_depsgraph_get()
        ev = ob.evaluated_get(dg)
        me = ev.to_mesh()
        verts = [ev.matrix_world @ v.co for v in me.vertices]
        polys = [tuple(p.vertices) for p in me.polygons]
        self.bvh = BVHTree.FromPolygons(verts, polys, all_triangles=False)
        ev.to_mesh_clear()

    def cast(self, origin, direction, dist=20.0):
        loc, nor, idx, d = self.bvh.ray_cast(Vector(origin), Vector(direction).normalized(), dist)
        return loc, nor

    def patch(self, name, origin, direction, us, vs, offset, mat, car,
              flip=False, smooth=True, u_axis=None):
        """Build a grid patch by ray-casting from `origin` along `direction`.
        us/vs are world-ish offsets applied on the plane perpendicular to dir."""
        d = Vector(direction).normalized()
        up = Vector((0, 0, 1))
        if abs(d.dot(up)) > 0.95:
            up = Vector((0, 1, 0))
        right = d.cross(up).normalized()
        up = right.cross(d).normalized()
        verts, faces = [], []
        ok = True
        grid = []
        for i, u in enumerate(us):
            row = []
            for j, v in enumerate(vs):
                o = Vector(origin) + right * u + up * v
                loc, nor = self.cast(o, d, 30.0)
                if loc is None:
                    ok = False
                    row.append(None)
                    continue
                p = loc + nor * offset
                row.append(p)
            grid.append(row)
        if not ok:
            return None
        idx = {}
        for i, row in enumerate(grid):
            for j, p in enumerate(row):
                if p is None:
                    continue
                idx[(i, j)] = len(verts)
                verts.append(tuple(p))
        for i in range(len(grid) - 1):
            for j in range(len(vs) - 1):
                q = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
                if all(k in idx for k in q):
                    f = tuple(idx[k] for k in q)
                    faces.append(f[::-1] if flip else f)
        ob = mesh_obj(name, verts, faces, car, smooth=smooth)
        ob.data.materials.append(mat)
        return ob

# ----------------------------------------------------------------------------
# surface-hugging details
# ----------------------------------------------------------------------------
def grid_from_casts(surf, car, name, rows, cols, fn, offset, mat, flip=False):
    """fn(i, j) -> (origin, direction) or None. Builds a quad grid."""
    pts = []
    for i in range(rows):
        row = []
        for j in range(cols):
            spec = fn(i, j)
            if spec is None:
                row.append(None)
                continue
            o, d = spec
            loc, nor = surf.cast(o, d, 40.0)
            if loc is None:
                row.append(None)
                continue
            row.append(loc + nor * offset)
        pts.append(row)
    verts, faces, idx = [], [], {}
    for i, row in enumerate(pts):
        for j, p in enumerate(row):
            if p is None:
                continue
            idx[(i, j)] = len(verts)
            verts.append(tuple(p))
    for i in range(rows - 1):
        for j in range(cols - 1):
            q = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            if all(k in idx for k in q):
                f = tuple(idx[k] for k in q)
                faces.append(f[::-1] if flip else f)
    if not faces:
        return None
    ob = mesh_obj(name, verts, faces, car)
    ob.data.materials.append(mat)
    return ob


def smoothstep(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def build_details(surf, car):
    paint = bpy.data.materials["Paint_Graphite"]
    glass = make_mat_ext("Glass_Tinted", (0.055, 0.070, 0.085), metallic=0.0,
                         rough=0.03, coat=1.0, coat_rough=0.02,
                         transmission=0.78, ior=1.50)
    chrome = make_mat_ext("Chrome", (0.72, 0.73, 0.75), metallic=1.0, rough=0.08,
                          coat=0.5, coat_rough=0.03)
    dar = make_mat_ext("Grille_Dark", (0.010, 0.011, 0.013), metallic=0.4, rough=0.30)
    lampglass = make_mat_ext("Lamp_Glass", (0.62, 0.66, 0.72), metallic=0.0, rough=0.05,
                             coat=1.0, coat_rough=0.01, transmission=0.45,
                             emission=(0.85, 0.90, 1.0), emit_strength=1.4)
    drl = make_mat_ext("DRL", (0.90, 0.93, 0.96), rough=0.12,
                       emission=(0.95, 0.97, 1.0), emit_strength=14.0)
    tail = make_mat_ext("Tail_Red", (0.26, 0.010, 0.012), metallic=0.0, rough=0.09,
                        coat=1.0, coat_rough=0.02,
                        emission=(0.80, 0.03, 0.04), emit_strength=3.0)
    taildark = make_mat_ext("Tail_Dark", (0.035, 0.004, 0.006), rough=0.16, coat=1.0)

    zt = lambda x: station_params(x)[1]
    zsh = lambda x: station_params(x)[2]
    wtp = lambda x: station_params(x)[4]

    # ---- windscreen (A-pillars left in body paint) -------------------------
    def ws(i, j):
        t = i / 11
        x = 1.010 - (1.010 - 0.315) * t
        half = wtp(x) * 0.885
        y = -half + 2 * half * (j / 13)
        return ((x, y, 3.6), (0, 0, -1))
    grid_from_casts(surf, car, "Glass_Windshield", 12, 14, ws, 0.006, glass)

    # ---- rear screen -------------------------------------------------------
    def rw(i, j):
        t = i / 9
        x = -1.000 - (1.640 - 1.000) * t
        half = wtp(x) * 0.875
        y = -half + 2 * half * (j / 13)
        return ((x, y, 3.6), (0, 0, -1))
    grid_from_casts(surf, car, "Glass_Rear", 10, 14, rw, 0.006, glass, flip=True)

    # ---- side glazing ------------------------------------------------------
    A_LINE = lambda z: 1.015 - 1.70 * (z - 0.980)
    C_LINE = lambda z: -1.285 + 0.78 * (z - 1.020)

    def side_win(name, xf, xr, zlow, nx=9, nz=5, top_off=0.062):
        for sign in (1, -1):
            def f(i, j, xf=xf, xr=xr, sign=sign, zlow=zlow):
                t = i / (nx - 1)
                x0, x1 = xf(1.20), xr(1.20)
                x_est = x0 + (x1 - x0) * t
                zt_ = zt(x_est) - top_off
                zmid = 0.5 * (zlow + zt_)
                xa = xf(zmid)
                xb = xr(zmid)
                x = xa + (xb - xa) * t
                z = zlow + (zt_ - zlow) * (j / (nz - 1))
                return ((x, sign * 1.50, z), (0, -sign, 0))
            grid_from_casts(surf, car, name + ("_L" if sign > 0 else "_R"),
                            nx, nz, f, 0.005, glass, flip=(sign < 0))

    side_win("Glass_FrontDoor", A_LINE, lambda z: -0.045, 1.030)
    side_win("Glass_RearDoor", lambda z: -0.115, C_LINE, 1.030)
    side_win("Glass_Quarter", lambda z: C_LINE(z) - 0.005,
             lambda z: C_LINE(z) - 0.225, 1.045, nx=4, nz=4, top_off=0.085)

    # ---- belt line / window chrome trim ------------------------------------
    for sign in (1, -1):
        pts = []
        for i in range(24):
            x = 0.980 - 2.30 * (i / 23)
            z = zsh(x) + 0.036
            loc, nor = surf.cast((x, sign * 1.5, z), (0, -sign, 0), 20)
            if loc:
                pts.append(loc + nor * 0.0022)
        if len(pts) > 2:
            cu = bpy.data.curves.new("belt", "CURVE")
            cu.dimensions = "3D"
            cu.bevel_depth = 0.006
            cu.bevel_resolution = 2
            sp = cu.splines.new("POLY")
            sp.points.add(len(pts) - 1)
            for k, q in enumerate(pts):
                sp.points[k].co = (q.x, q.y, q.z, 1)
            ob = bpy.data.objects.new("BeltChrome" + ("_L" if sign > 0 else "_R"), cu)
            car.objects.link(ob)
            ob.data.materials.append(chrome)
            bpy.context.view_layer.objects.active = ob
            ob.select_set(True)
            bpy.ops.object.convert(target="MESH")
            ob.select_set(False)

    # ---- head lamps --------------------------------------------------------
    for sign in (1, -1):
        def hl(i, j, sign=sign):
            t = i / 9
            y = (0.410 + 0.455 * t) * sign
            z = 0.715 + 0.100 * (j / 4) - 0.026 * smoothstep(t)
            return ((3.4, y, z), (-1, 0, 0))
        grid_from_casts(surf, car, "Lamp_Head" + ("_L" if sign > 0 else "_R"),
                        10, 5, hl, 0.006, lampglass)
        for k, (zo, ln) in enumerate(((0.722, 0.855), (0.690, 0.830))):
            def dr(i, j, sign=sign, zo=zo, ln=ln):
                t = i / 9
                y = (0.425 + (ln - 0.425) * t) * sign
                z = zo + 0.040 * (j / 1) - 0.030 * smoothstep(t)
                return ((3.4, y, z), (-1, 0, 0))
            grid_from_casts(surf, car, "DRL%d%s" % (k, "_L" if sign > 0 else "_R"),
                            10, 2, dr, 0.0095, drl)

    # ---- tail lamps --------------------------------------------------------
    def tl(i, j):
        y = -0.800 + 1.600 * (i / 15)
        z = 0.880 + 0.088 * (j / 3)
        return ((-3.4, y, z), (1, 0, 0))
    grid_from_casts(surf, car, "Lamp_Tail", 16, 4, tl, 0.004, tail, flip=True)

    def tlt(i, j):
        y = -0.800 + 1.600 * (i / 15)
        z = 0.872 + 0.012 * (j / 1)
        return ((-3.4, y, z), (1, 0, 0))
    grid_from_casts(surf, car, "Lamp_Tail_Slit", 16, 2, tlt, 0.0045,
                    taildark, flip=True)

    # ---- grille ------------------------------------------------------------
    def gr(i, j):
        y = -0.415 + 0.830 * (i / 13)
        z = 0.470 + 0.190 * (j / 7)
        return ((3.4, y, z), (-1, 0, 0))
    grid_from_casts(surf, car, "Grille", 14, 8, gr, 0.005, dar)
    for k in range(5):
        zk = 0.492 + 0.038 * k

        def sl(i, j, zk=zk):
            y = -0.405 + 0.810 * (i / 13)
            return ((3.4, y, zk + 0.007 * j), (-1, 0, 0))
        grid_from_casts(surf, car, "Grille_Slat%d" % k, 14, 2, sl, 0.0105, chrome)

    # ---- lower intake + diffuser ------------------------------------------
    def it(i, j):
        y = -0.625 + 1.250 * (i / 13)
        z = 0.335 + 0.100 * (j / 3)
        return ((3.4, y, z), (-1, 0, 0))
    grid_from_casts(surf, car, "Intake", 14, 4, it, 0.003, dar)

    def df(i, j):
        y = -0.660 + 1.320 * (i / 11)
        z = 0.350 + 0.080 * (j / 2)
        return ((-3.4, y, z), (1, 0, 0))
    grid_from_casts(surf, car, "Diffuser", 12, 3, df, 0.003, dar, flip=True)

    # ---- rocker / sill -----------------------------------------------------
    for sign in (1, -1):
        def rk(i, j, sign=sign):
            x = 0.980 - 1.960 * (i / 15)
            z = 0.296 + 0.058 * (j / 1)
            return ((x, sign * 1.5, z), (0, -sign, 0))
        grid_from_casts(surf, car, "Rocker" + ("_L" if sign > 0 else "_R"),
                        16, 2, rk, 0.003, dar)

    # ---- shut lines --------------------------------------------------------
    def poly_line(name, pts, bevel=0.0034):
        if len(pts) < 2:
            return
        cu = bpy.data.curves.new(name, "CURVE")
        cu.dimensions = "3D"
        cu.bevel_depth = bevel
        cu.bevel_resolution = 2
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for k, q in enumerate(pts):
            sp.points[k].co = (q.x, q.y, q.z, 1)
        ob = bpy.data.objects.new(name, cu)
        car.objects.link(ob)
        ob.data.materials.append(dar)
        bpy.context.view_layer.objects.active = ob
        ob.select_set(True)
        bpy.ops.object.convert(target="MESH")
        ob.select_set(False)

    for x in (0.640, -0.070, -1.310):
        for sign in (1, -1):
            pts = []
            for i in range(15):
                z = 0.330 + (zsh(x) - 0.020 - 0.330) * (i / 14)
                loc, nor = surf.cast((x, sign * 1.5, z), (0, -sign, 0), 20)
                if loc:
                    pts.append(loc + nor * 0.0018)
            poly_line("DoorLine" + ("_L" if sign > 0 else "_R"), pts)

    # character line along the flank
    for sign in (1, -1):
        pts = []
        for i in range(22):
            x = 1.90 - 3.60 * (i / 21)
            z = 0.760 + 0.030 * math.sin(math.pi * i / 21)
            loc, nor = surf.cast((x, sign * 1.5, z), (0, -sign, 0), 20)
            if loc:
                pts.append(loc + nor * 0.0016)
        poly_line("CharLine" + ("_L" if sign > 0 else "_R"), pts, 0.0026)

    for nm, x, y0, y1 in (("HoodLine", 2.135, -0.800, 0.800),
                          ("TrunkLine", -1.720, -0.760, 0.760)):
        pts = []
        for i in range(17):
            y = y0 + (y1 - y0) * (i / 16)
            loc, nor = surf.cast((x, y, 3.5), (0, 0, -1), 10)
            if loc:
                pts.append(loc + nor * 0.0015)
        poly_line(nm, pts, 0.0032)

    # ---- door handles ------------------------------------------------------
    for sign in (1, -1):
        for x in (0.330, -0.520):
            loc, nor = surf.cast((x, sign * 1.5, zsh(x) - 0.065), (0, -sign, 0), 20)
            if not loc:
                continue
            bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
            h = bpy.context.object
            h.name = "Handle" + ("_L" if sign > 0 else "_R")
            link(h, car)
            h.scale = (0.092, 0.020, 0.020)
            h.location = loc + nor * 0.010
            h.data.materials.append(chrome)
            b = h.modifiers.new("bev", "BEVEL")
            b.width = 0.007
            b.segments = 3
            apply_modifier(h, b)
            for pl in h.data.polygons:
                pl.use_smooth = True

    # ---- mirrors -----------------------------------------------------------
    for sign in (1, -1):
        loc, nor = surf.cast((0.700, sign * 1.5, 1.070), (0, -sign, 0), 20)
        if not loc:
            continue
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
        m = bpy.context.object
        m.name = "Mirror" + ("_L" if sign > 0 else "_R")
        link(m, car)
        m.scale = (0.052, 0.098, 0.052)
        m.location = (loc.x + 0.030, loc.y + sign * 0.085, loc.z + 0.010)
        m.rotation_euler = (sign * RAD(6), 0, sign * RAD(-6))
        m.data.materials.append(paint)
        add_subsurf(m, 2, 2)
        apply_modifier(m, m.modifiers["subsurf"])
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
        stk = bpy.context.object
        stk.name = "MirrorStalk"
        link(stk, car)
        stk.scale = (0.026, 0.052, 0.013)
        stk.location = (loc.x + 0.008, loc.y + sign * 0.036, loc.z - 0.004)
        stk.data.materials.append(dar)

    # ---- exhaust -----------------------------------------------------------
    for sign in (1, -1):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.042, depth=0.12, vertices=24,
                                            location=(-2.345, sign * 0.585, 0.372),
                                            rotation=(0, RAD(90), 0))
        ex = bpy.context.object
        ex.name = "Exhaust"
        link(ex, car)
        ex.data.materials.append(chrome)
        for pl in ex.data.polygons:
            pl.use_smooth = True


# ----------------------------------------------------------------------------
# studio
# ----------------------------------------------------------------------------
def build_studio():
    st = col("STUDIO")
    # cyclorama: bowl revolved
    prof = [(0.0, 0.0)]
    RF, RW, ZH = 13.0, 40.0, 17.0
    for i in range(1, 9):
        prof.append((RF * i / 8, 0.0))
    for i in range(1, 15):
        a = (math.pi / 2) * (i / 14)
        r = RF + (RW - RF) * math.sin(a)
        z = ZH * (1 - math.cos(a))
        prof.append((r, z))
    seg = 128
    verts, faces = [], []
    n = len(prof)
    for i in range(seg):
        a = TAU * i / seg
        for (r, z) in prof:
            verts.append((r * math.cos(a), r * math.sin(a), z))
    for i in range(seg):
        i2 = (i + 1) % seg
        for k in range(n - 1):
            faces.append((i * n + k, i2 * n + k, i2 * n + k + 1, i * n + k + 1))
    cyclo = mesh_obj("Cyclorama", verts, faces, st, smooth=True)
    floor_mat = make_mat_ext("Studio_Graphite", (0.013, 0.015, 0.018),
                             metallic=0.0, rough=0.42)
    cyclo.data.materials.append(floor_mat)
    edge_split(cyclo, 60)

    world = bpy.data.worlds.new("World")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.006, 0.007, 0.009, 1)
    bg.inputs[1].default_value = 1.0

    def area(name, loc, rot, size, size_y, energy, color=(1, 1, 1), shape="RECTANGLE"):
        d = bpy.data.lights.new(name, "AREA")
        d.energy = energy
        d.shape = shape
        d.size = size
        d.size_y = size_y
        d.color = color
        o = bpy.data.objects.new(name, d)
        st.objects.link(o)
        o.location = loc
        o.rotation_euler = rot
        return o

    # big overhead softbox
    area("Softbox_Top", (0.2, 0.0, 4.9), (0, 0, 0), 6.5, 3.0, 900,
         (1.0, 0.985, 0.96))
    # overhead strip behind (roof highlight)
    area("Strip_Roof", (-1.2, 0.0, 3.4), (0, 0, 0), 0.45, 5.2, 420,
         (0.86, 0.92, 1.0))
    # side strips
    area("Strip_Left", (0.6, 4.6, 2.25), (RAD(-75), 0, RAD(8)), 0.35, 5.0, 300,
         (0.92, 0.95, 1.0))
    area("Strip_Right", (0.6, -4.6, 2.25), (RAD(75), 0, RAD(-8)), 0.35, 5.0, 260,
         (0.92, 0.95, 1.0))
    # warm rim from behind
    area("Rim_Warm", (-6.2, 1.6, 2.6), (RAD(72), 0, RAD(-24)), 2.4, 2.4, 520,
         (1.0, 0.72, 0.46))
    # soft front fill
    area("Fill_Front", (6.0, -2.4, 1.6), (RAD(78), 0, RAD(56)), 3.0, 2.0, 90,
         (0.85, 0.90, 1.0))

    # subtle haze
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 4.0))
    vol = bpy.context.object
    vol.name = "Haze"
    link(vol, st)
    vol.scale = (26, 26, 12)
    vm = bpy.data.materials.new("Haze_Mat")
    vm.use_nodes = True
    nt = vm.node_tree
    nt.nodes.remove(nt.nodes["Principled BSDF"])
    out = nt.nodes["Material Output"]
    sc = nt.nodes.new("ShaderNodeVolumeScatter")
    sc.inputs["Color"].default_value = (0.62, 0.68, 0.78, 1)
    sc.inputs["Density"].default_value = 0.0012
    sc.inputs["Anisotropy"].default_value = 0.35
    nt.links.new(sc.outputs[0], out.inputs["Volume"])
    vol.data.materials.append(vm)
    vol.visible_shadow = False
    return st

# ----------------------------------------------------------------------------
# cameras & render
# ----------------------------------------------------------------------------
def setup_cycles():
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "CUDA"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = "GPU"
    except Exception as e:
        print("GPU setup failed:", e)
        sc.cycles.device = "CPU"
    sc.cycles.samples = 96
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 10
    sc.cycles.transmission_bounces = 10
    sc.cycles.glossy_bounces = 6
    sc.cycles.caustics_reflective = False
    sc.cycles.caustics_refractive = False
    sc.cycles.blur_glossy = 1.0
    sc.cycles.sample_clamp_indirect = 6.0
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.compression = 15
    sc.view_settings.view_transform = "AgX"
    try:
        sc.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    sc.view_settings.exposure = -0.6


def make_camera(name, target, az_deg, dist, height, lens, shift_x=0.0, shift_y=0.0,
                collection=None):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.sensor_width = 36
    cd.shift_x = shift_x
    cd.shift_y = shift_y
    cam = bpy.data.objects.new(name, cd)
    (collection or bpy.context.scene.collection).objects.link(cam)
    t = Vector(target)
    az = RAD(az_deg)
    pos = Vector((t.x + math.cos(az) * dist, t.y + math.sin(az) * dist, height))
    cam.location = pos
    d = (t - pos)
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return cam


def render_to(cam, path, w, h, samples):
    sc = bpy.context.scene
    sc.camera = cam
    sc.render.resolution_x = w
    sc.render.resolution_y = h
    sc.render.resolution_percentage = 100
    sc.cycles.samples = samples
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("rendered", path)


# ----------------------------------------------------------------------------
# main
# ----------------------------------------------------------------------------
def main():
    clear_scene()
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0

    car = col("CAR")
    body = build_body(car)
    surf = Surf(body)
    build_details(surf, car)

    for name, x, side in (("Wheel_FL", WHEELBASE_FRONT, 1),
                          ("Wheel_FR", WHEELBASE_FRONT, -1),
                          ("Wheel_RL", WHEELBASE_REAR, 1),
                          ("Wheel_RR", WHEELBASE_REAR, -1)):
        root = build_wheel(name, car, side)
        place_wheel(root, x, side)

    studio = build_studio()

    # hotspots (empties, exported as glTF nodes)
    hs = {
        "HOTSPOT_engine": (1.62, 0.0, 0.86),
        "HOTSPOT_suspension": (1.45, 0.46, 0.50),
        "HOTSPOT_brakes": (1.45, 0.80, 0.36),
        "HOTSPOT_wheels": (-1.43, 0.80, 0.36),
        "HOTSPOT_body": (0.05, 0.93, 0.78),
        "HOTSPOT_climate": (0.55, 0.0, 1.18),
    }
    for name, loc in hs.items():
        e = bpy.data.objects.new(name, None)
        car.objects.link(e)
        e.location = loc
        e.empty_display_size = 0.12
        e.empty_display_type = "PLAIN_AXES"
        e["hotspot"] = name.replace("HOTSPOT_", "")
        e["zone"] = name

    # cameras
    cams = col("CAMERAS")
    hero = make_camera("CAM_Hero", (0.10, 0.0, 0.78), 36.0, 7.9, 0.80, 50,
                       shift_x=-0.085, collection=cams)
    mobile = make_camera("CAM_Mobile", (0.15, 0.0, 1.55), 40.0, 13.6, 0.95, 55,
                         shift_x=0.0, shift_y=0.0, collection=cams)
    wheel = make_camera("CAM_Wheel", (1.44, 0.86, 0.36), 62.0, 1.35, 0.52, 75,
                        collection=cams)
    flank = make_camera("CAM_Flank", (-0.10, 0.90, 0.86), 14.0, 4.6, 0.95, 105,
                        collection=cams)
    sc.camera = hero

    dbg = col("DBG")
    for nm, loc, rot in (("CAM_Side", (0, 12, 0.75), (90, 0, 180)),
                         ("CAM_Front", (12, 0, 0.75), (90, 0, 90)),
                         ("CAM_Top", (0, 0, 12), (0, 0, 180))):
        cd = bpy.data.cameras.new(nm)
        cd.type = "ORTHO"
        cd.ortho_scale = 5.6
        c = bpy.data.objects.new(nm, cd)
        dbg.objects.link(c)
        c.location = loc
        c.rotation_euler = tuple(RAD(a) for a in rot)

    setup_cycles()

    if "--wb" in ARGS:
        sc.render.engine = "BLENDER_WORKBENCH"
        sc.display.shading.light = "STUDIO"
        sc.display.shading.color_type = "RANDOM"
        sc.display.shading.show_cavity = True
        for c in (hero, mobile, wheel, flank, bpy.data.objects["CAM_Side"],
                  bpy.data.objects["CAM_Front"], bpy.data.objects["CAM_Top"]):
            sc.camera = c
            sc.render.resolution_x = 1000
            sc.render.resolution_y = 625 if c is not mobile else 1300
            sc.render.filepath = os.path.join(HERE, "wb-%s.png" % c.name)
            bpy.ops.render.render(write_still=True)
        bpy.ops.wm.save_as_mainfile(filepath=BLEND)
        return

    if STAGE == "test":
        render_to(hero, os.path.join(HERE, "test-hero.png"), 800, 500, 24)
        render_to(wheel, os.path.join(HERE, "test-wheel.png"), 600, 450, 24)
        bpy.ops.wm.save_as_mainfile(filepath=BLEND)
        return

    # save blend first
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)

    # GLB export (car only, incl. hotspot empties)
    bpy.ops.object.select_all(action="DESELECT")
    for o in car.objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = body
    kw = dict(filepath=OUT_GLB, export_format="GLB", use_selection=True,
              export_apply=True, export_yup=True, export_extras=True,
              export_texcoords=False, export_normals=True,
              export_cameras=False, export_lights=False, export_animations=False,
              export_materials="EXPORT")
    try:
        bpy.ops.export_scene.gltf(**kw)
    except TypeError as e:
        print("gltf kwargs issue:", e)
        kw.pop("export_texcoords", None)
        bpy.ops.export_scene.gltf(**kw)
    print("glb", os.path.getsize(OUT_GLB))

    # triangles
    dg = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for o in car.objects:
        if o.type != "MESH":
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        ev.to_mesh_clear()
    print("CAR_TRIS", tris)

    render_to(hero, os.path.join(HERE, "render-hero-1920.png"), 1920, 1200, 96)
    render_to(mobile, os.path.join(HERE, "render-mobile-900.png"), 900, 1200, 72)
    render_to(wheel, os.path.join(HERE, "render-detail-wheel.png"), 1200, 900, 80)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)


main()