class_name LifeBatch
extends RefCounted
# Batches only the frozen, opaque, static GLB. No game entities, colliders or animated transforms.
static func build(host: Node3D, model: Node3D, nodes: Array[Node], mode: String, cell_size: float) -> Dictionary:
	var groups: Dictionary = {}
	var all_bounds := AABB()
	var bounds_initialized := false
	for node: MeshInstance3D in nodes:
		var transform := node.global_transform
		if transform.basis.determinant()<=0 or not node.is_visible_in_tree(): return {}
		var bounds := transform * node.mesh.get_aabb()
		all_bounds = all_bounds.merge(bounds) if bounds_initialized else bounds
		bounds_initialized = true
		if mode=="individual": continue
		var keys: Array = [node.mesh.get_instance_id()]
		# The cloned unlit overrides already preserve imported material parameters.
		# Reject transparent meshes to avoid introducing instance sorting changes.
		var active: Array[Material] = []
		for i in range(node.mesh.get_surface_count()):
			var material := node.get_active_material(i)
			if not material is BaseMaterial3D or material.transparency!=BaseMaterial3D.TRANSPARENCY_DISABLED: return {}
			keys.append(material.get_instance_id())
			active.append(material)
		var cell := Vector2i.ZERO
		if mode=="cells":
			cell = Vector2i(floori(bounds.get_center().x/cell_size),floori(bounds.get_center().z/cell_size))
		keys.append(cell.x)
		keys.append(cell.y)
		var key := JSON.stringify(keys)
		if not groups.has(key):
			groups[key] = {"mesh":node.mesh,"materials":active,"transforms":[],"origin":Vector3(cell.x*cell_size,0,cell.y*cell_size)}
		var data: Dictionary = groups[key]
		transform.origin -= data.origin
		data.transforms.append(transform)
	var source_bounds := [all_bounds.position.x,all_bounds.position.y,all_bounds.position.z,all_bounds.end.x,all_bounds.end.y,all_bounds.end.z]
	if mode=="individual":
		return {"groups":nodes.size(),"represented_instances":nodes.size(),"source_bounds":source_bounds}
	var batch_root := Node3D.new()
	batch_root.name="BatchedStatic"
	host.add_child(batch_root)
	var mesh_cache: Dictionary = {}
	var represented := 0
	for data: Dictionary in groups.values():
		var ids: Array = [data.mesh.get_instance_id()]
		for mat: Material in data.materials: ids.append(mat.get_instance_id())
		var mesh_key := JSON.stringify(ids)
		if not mesh_cache.has(mesh_key):
			var copy: Mesh = data.mesh.duplicate()
			for i in range(copy.get_surface_count()): copy.surface_set_material(i,data.materials[i])
			mesh_cache[mesh_key]=copy
		var multi := MultiMesh.new()
		multi.transform_format=MultiMesh.TRANSFORM_3D
		multi.mesh=mesh_cache[mesh_key]
		multi.instance_count=data.transforms.size()
		var local_bounds := AABB()
		for i in range(data.transforms.size()):
			var xf: Transform3D = data.transforms[i]
			multi.set_instance_transform(i,xf)
			var b := xf * multi.mesh.get_aabb()
			local_bounds=b if i==0 else local_bounds.merge(b)
		multi.custom_aabb=local_bounds
		var instance := MultiMeshInstance3D.new()
		instance.multimesh=multi
		instance.position=data.origin
		instance.cast_shadow=GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		batch_root.add_child(instance)
		represented+=multi.instance_count
	if represented!=nodes.size(): return {}
	model.free()
	return {"groups":groups.size(),"represented_instances":represented,"source_bounds":source_bounds,"material_mesh_variants":mesh_cache.size()}
