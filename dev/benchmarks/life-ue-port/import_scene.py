"""Executed by UE 5.9 Python commandlet; no viewport/GPU required."""
import os, json, math, traceback, sys
from pathlib import Path
import unreal
sys.path.insert(0, str(Path(__file__).parent))
from prepare_unlit import prepare

def v(a): return unreal.Vector(100*a[0],100*a[2],100*a[1])
def vec(a): return [a.x,a.y,a.z]

def run():
    manifest_path=Path(os.environ["LIFE_PORT_MANIFEST"])
    out=Path(os.environ["LIFE_PORT_OUTPUT"])
    out.mkdir(parents=True,exist_ok=True)
    manifest, evidence=prepare(manifest_path,out/"life-unlit.glb")
    world=unreal.EditorLoadingAndSavingUtils.new_blank_map(False)
    assert world, "could not create blank map"
    assert unreal.EditorLoadingAndSavingUtils.save_map(world,"/Game/LifePort"), "could not save blank map"
    manager=unreal.InterchangeManager.get_interchange_manager_scripted()
    source=unreal.InterchangeManager.create_source_data(str(out/"life-unlit.glb"))
    params=unreal.ImportAssetParameters()
    params.set_editor_property("is_automated",True)
    params.set_editor_property("replace_existing",True)
    assert manager.import_scene("/Game/Imported",source,params), "native Interchange scene import failed"
    actors=unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    meshes=[]
    for actor in actors.get_all_level_actors():
        for comp in actor.get_components_by_class(unreal.StaticMeshComponent):
            mesh=comp.get_editor_property("static_mesh")
            if not mesh: continue
            wloc=vec(comp.get_world_location())
            bs=comp.bounds if hasattr(comp,"bounds") else None
            # Disable extra shadow draws, preserve same asset and geometry.
            comp.set_editor_property("cast_shadow", False)
            mat=[]
            for i in range(comp.get_num_materials()):
                item=comp.get_material(i)
                mat.append(str(item.get_path_name()) if item else None)
            meshes.append({"asset":mesh.get_path_name(),"actor":actor.get_actor_label(),"world_cm":wloc,
                           "triangles":mesh.get_num_triangles(0),"materials":mat})
    assert len(meshes)==manifest["scene"]["meshes"], f"expected 49 independently placed meshes, got {len(meshes)}"
    assert sum(m["triangles"] for m in meshes)==manifest["scene"]["triangles"], "triangle count differs"
    unreal.EditorAssetLibrary.save_directory("/Game/Imported",only_if_is_dirty=False,recursive=True)
    assert unreal.EditorLoadingAndSavingUtils.save_map(world,"/Game/LifePort"),"save map after native import failed"
    evidence.update({"importedMeshes":meshes,"importedTriangles":sum(m["triangles"] for m in meshes),
                     "engineVersion":unreal.SystemLibrary.get_engine_version(),"projectMap":"/Game/LifePort",
                     "cameraHorizontalFov":math.degrees(2*math.atan(math.tan(math.radians(manifest["camera"]["fovY"])/2)*manifest["render"]["width"]/manifest["render"]["height"])),
                     "cameraUEcm":[{"t":f["t"],"position":vec(v(f["position"])),"target":vec(v(f["target"]))} for f in manifest["camera"]["keyframes"]],
                     "gpuMeasured":False})
    (out/"import-receipt.json").write_text(json.dumps(evidence,indent=2),encoding="utf-8")
    unreal.log("LIFE_PORT_IMPORT_OK")

try: run()
except Exception:
    unreal.log_error(traceback.format_exc())
    raise
