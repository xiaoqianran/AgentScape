extends Node3D
const Batcher = preload("res://life_batch.gd")

var camera := Camera3D.new()
var points: Array = []
var rows: Array = []
var root_data: Dictionary
var warmup := 5.0
var duration := 10.0
var begin := 0
var last := 0
var warm_frames := 0
var measuring := false
var started := false
var meshes := 0
var batch_mode := "individual"
var cell_size := 48.0
var batch_stats: Dictionary = {}
var batch_ms := 0.0
var triangles := 0
var digest := ""
var asset_hash := ""
var import_ms := 0.0
var viewport_size := Vector2i(1280,720)

func fail(message: String):
	push_error(message)
	get_tree().quit(2)

func arg(name: String) -> String:
	var args := OS.get_cmdline_user_args()
	var i := args.find(name)
	return args[i+1] if i>=0 and i+1<args.size() else ""

func v(value: Array) -> Vector3:
	return Vector3(value[0],value[1],value[2])

func _ready():
	add_child(camera)
	var t0 := Time.get_ticks_usec()
	var path := arg("--manifest")
	if path.is_empty() or not FileAccess.file_exists(path):
		fail("Specify absolute --manifest path"); return
	digest = FileAccess.get_sha256(path)
	var raw: Variant = JSON.parse_string(FileAccess.get_file_as_string(path))
	if not raw is Dictionary:
		fail("Malformed manifest"); return
	root_data = raw
	batch_mode=arg("--batch") if not arg("--batch").is_empty() else "individual"
	cell_size=float(arg("--cell-size")) if not arg("--cell-size").is_empty() else 48.0
	if batch_mode not in ["individual","global","cells"] or cell_size<=0:
		fail("Invalid batch mode or cell size");return
	if not load_fixture(path):
		fail("Invalid manifest or frozen GLB"); return
	import_ms = (Time.get_ticks_usec()-t0)/1000.0
	if "--check-only" in OS.get_cmdline_user_args():
		print("CHECK_OK ",JSON.stringify({"mesh_nodes":meshes,"scene_triangles":triangles,"batch_mode":batch_mode,"batch_stats":batch_stats,"batch_ms":batch_ms,"manifest_sha256":digest,"asset_sha256":asset_hash,"import_ms":import_ms}))
		get_tree().quit(); return
	if DisplayServer.get_name()=="headless":
		fail("Headless supports --check-only, not render measurements");return
	get_window().size = viewport_size
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
	Engine.max_fps = 0
	RenderingServer.viewport_set_measure_render_time(get_viewport().get_viewport_rid(),true)
	move_camera(0)
	begin=Time.get_ticks_usec()
	last=begin
	started=true

func load_fixture(path: String) -> bool:
	if root_data.get("version")!=1 or root_data.get("coordinateSystem")!="gltf-rh-y-up-meters":return false
	var scene: Dictionary=root_data.get("scene",{})
	var render: Dictionary=root_data.get("render",{})
	var view: Dictionary=root_data.get("camera",{})
	var bench: Dictionary=root_data.get("benchmark",{})
	if render.get("mode")!="unlit" or render.get("vsync")!=false or render.get("targetFps")!=0:return false
	viewport_size=Vector2i(int(render.get("width",0)),int(render.get("height",0)))
	if viewport_size.x<1 or viewport_size.y<1:return false
	var file:=path.get_base_dir().path_join(str(scene.get("glb",""))).simplify_path()
	if not FileAccess.file_exists(file):return false
	asset_hash=FileAccess.get_sha256(file)
	if scene.get("sha256")!=asset_hash:return false
	var importer:=GLTFDocument.new()
	var state:=GLTFState.new()
	if importer.append_from_file(file,state)!=OK:return false
	var model:=importer.generate_scene(state)
	if model==null:return false
	add_child(model)
	var imported:=model.find_children("*","MeshInstance3D",true,false)
	if imported.is_empty():return false
	meshes=imported.size()
	var cache:Dictionary={}
	for mesh_node:MeshInstance3D in imported:
		mesh_node.cast_shadow=GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		for i in range(mesh_node.mesh.get_surface_count()):
			var arrays := mesh_node.mesh.surface_get_arrays(i)
			if mesh_node.mesh.surface_get_primitive_type(i)!=Mesh.PRIMITIVE_TRIANGLES:return false
			var indices:PackedInt32Array = arrays[Mesh.ARRAY_INDEX] if arrays[Mesh.ARRAY_INDEX]!=null else PackedInt32Array()
			triangles+=int((indices.size() if indices.size()>0 else arrays[Mesh.ARRAY_VERTEX].size())/3.0)
			var mat:=mesh_node.get_active_material(i)
			if mat not in cache:
				if mat!=null and not mat is BaseMaterial3D:return false
				var clone:BaseMaterial3D=StandardMaterial3D.new() if mat==null else mat.duplicate()
				clone.shading_mode=BaseMaterial3D.SHADING_MODE_UNSHADED
				cache[mat]=clone
			mesh_node.set_surface_override_material(i,cache[mat])
	for light:Light3D in model.find_children("*","Light3D",true,false):light.visible=false
	var batch_start := Time.get_ticks_usec()
	batch_stats=Batcher.build(self,model,imported,batch_mode,cell_size)
	batch_ms=float(Time.get_ticks_usec()-batch_start)/1000
	if batch_stats.is_empty():return false
	var env_node:=WorldEnvironment.new()
	var env:=Environment.new()
	env.background_mode=Environment.BG_COLOR
	env.background_color=Color.from_string(str(render.get("clearColor","#e8eee6")),Color(0.91,0.93,0.90))
	env.tonemap_mode=Environment.TONE_MAPPER_LINEAR
	env_node.environment=env
	add_child(env_node)
	camera.fov=float(view.get("fovY",60))
	camera.near=float(view.get("near",0.05))
	camera.far=float(view.get("far",100))
	camera.current=true
	points=view.get("keyframes",[])
	duration=float(view.get("durationSec",0))
	warmup=float(bench.get("warmupSec",5))
	if points.size()<2 or duration<=0 or warmup<=0 or not is_equal_approx(float(bench.get("measureSec",0)),duration):return false
	var prev:float=-1
	for p in points:
		if not p is Dictionary or not p.has("t") or not p.has("position") or not p.has("target") or float(p.t)<=prev:return false
		if p.position.size()!=3 or p.target.size()!=3:return false
		prev=float(p.t)
	return float(points[0].t)==0 and is_equal_approx(float(points[-1].t),duration) and int(scene.get("meshes",meshes))==meshes and int(scene.get("triangles",triangles))==triangles

func move_camera(t:float):
	var i:=0
	while i<points.size()-2 and float(points[i+1].t)<t:i+=1
	var a:Dictionary=points[i]
	var b:Dictionary=points[i+1]
	var fraction:=clampf((t-float(a.t))/(float(b.t)-float(a.t)),0,1)
	camera.position=v(a.position).lerp(v(b.position),fraction)
	camera.look_at(v(a.target).lerp(v(b.target),fraction))

func _process(_delta:float):
	if not started:return
	var now:=Time.get_ticks_usec()
	var t:float=(now-begin)/1000000.0
	if not measuring:
		if t>=warmup:
			measuring=true
			begin=now
			move_camera(0)
		else:
			warm_frames+=1
			move_camera(t/warmup*duration)
		last=now
		return
	var vp:=get_viewport().get_viewport_rid()
	rows.append({"frame_ms":(now-last)/1000.0,"time_sec":t,
		"process_ms":Performance.get_monitor(Performance.TIME_PROCESS)*1000,
		"render_cpu_ms":RenderingServer.viewport_get_measured_render_time_cpu(vp),
		"render_gpu_ms":RenderingServer.viewport_get_measured_render_time_gpu(vp),
		"static_mem_bytes":Performance.get_monitor(Performance.MEMORY_STATIC),
		"video_mem_bytes":Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED),
		"draw_calls":Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME),
		"render_objects":Performance.get_monitor(Performance.RENDER_TOTAL_OBJECTS_IN_FRAME),
		"primitives":Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)})
	last=now
	move_camera(minf(t,duration))
	if t>=duration:
		started=false
		call_deferred("finish")

func quantile(key:String,q:float)->Variant:
	var values:Array=[]
	for row in rows:
		if is_finite(row[key]):values.append(row[key])
	if values.is_empty():return null
	values.sort()
	return values[clampi(ceili(q*values.size())-1,0,values.size()-1)]

func finish():
	var metrics:Dictionary={}
	for key in rows[0]:
		if key=="time_sec":continue
		metrics[key]={"p50":quantile(key,.5),"p95":quantile(key,.95)}
	for key in ["render_gpu_ms","render_cpu_ms"]:
		if metrics[key].p95<=0:metrics[key]=null
	var result:Dictionary={"engine":"godot","version":Engine.get_version_info()["string"],
		"renderer":RenderingServer.get_current_rendering_method(),"adapter":RenderingServer.get_video_adapter_name(),
		"viewport":[get_viewport().get_visible_rect().size.x,get_viewport().get_visible_rect().size.y],
		"manifest_sha256":digest,"asset_sha256":asset_hash,"mesh_nodes":meshes,"scene_triangles":triangles,"batch_mode":batch_mode,"batch_stats":batch_stats,"batch_ms":batch_ms,"import_ms":import_ms,
		"warmup_sec":warmup,"measure_sec":duration,"warmup_frames":warm_frames,"sample_frames":rows.size(),
		"metrics":metrics,"samples":rows,"cell_size":cell_size}
	var output:=arg("--capture-dir")
	if not output.is_empty():
		if DirAccess.make_dir_recursive_absolute(output)!=OK:fail("Capture directory unavailable");return
		var captures: Dictionary={}
		# No timed frame allocates or reads a screenshot. Two draw waits settle transform/render state.
		for point in points:
			move_camera(float(point.t))
			await RenderingServer.frame_post_draw
			await RenderingServer.frame_post_draw
			var file_name: String = "t%04d.png" % roundi(float(point.t)*1000)
			captures[file_name] = get_viewport().get_texture().get_image().save_png(output.path_join(file_name))
		result["captures"]=captures
	output=arg("--capture")
	if not output.is_empty():
		move_camera(duration)
		await RenderingServer.frame_post_draw
		result["capture_error"]=get_viewport().get_texture().get_image().save_png(output)
	output=arg("--out")
	if output.is_empty():print(JSON.stringify(result))
	else:
		var file:=FileAccess.open(output,FileAccess.WRITE)
		if file==null:fail("Could not write output");return
		file.store_string(JSON.stringify(result))
	get_tree().quit()
