# One variant, drawn well

Draw the idea with your number from the `brief.md` you were given, as the best designer you know would: it is the only one you have. Read the brief and its pictures, nothing else, and start writing at once. Write `<number>.html` beside it, in one go and in exactly this shape, then say "ok". Take no picture and check nothing.

A still picture, unless the brief says it moves or is touched. Every CSS class starts with `vN`. Spend the lines on what is seen: at most 120, for 3D 180.

2D, in HTML, CSS and inline SVG:

`<choice name="One to three words"><style>.vN{width:320px;height:660px;position:relative;overflow:hidden;border-radius:18px}…</style><div class="vN">…</div></choice>`

3D:

```html
<choice name="One to three words"
	><canvas data-stage="sN" style="width:320px;height:430px"></canvas>
	<script type="module">
		import * as THREE from 'three'
		stage('sN', ({scene, camera, turn}) => {
			// Lights in scene, shapes in turn, y is up. Soft shadows, tone mapping and a faint room light are already there.
		})
	</script>
</choice>
```

For 3D: one strong silhouette, near, middle and far, one warm against one cold light, many small repeated details from loops and InstancedMesh, slightly uneven. Nothing floats, nothing is a bare box.
