import { useEffect, useRef } from 'react'

// One sheet of cloth. Its folds come from a picture (cloth-map.webp); the light, the colour and
// the slow breathing are worked out live. Without WebGL or a graphics card the CSS version underneath stays.

const MAP = '/media/satin/cloth-map.webp'

const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }'

const FRAGMENT = `
precision highp float;
uniform sampler2D map;
uniform vec2 size, aim;
uniform float time, turn;
uniform vec3 from, to;

vec3 tone(float b, vec3 c) {
  float g = dot(c, vec3(0.3333));
  vec3 deep = clamp((c - g) * 1.15 + g, 0.0, 1.0) * 0.16;
  vec3 mid = clamp((c - g) * 1.12 + g, 0.0, 1.0) * 0.62;
  vec3 top = c + (1.0 - c) * 0.36;
  if (b < 0.28) return mix(deep, mid, b / 0.28);
  if (b < 0.62) return mix(mid, c, (b - 0.28) / 0.34);
  return mix(c, top, min((b - 0.62) / 0.5, 1.0));
}

void main() {
  vec2 at = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size;
  float shape = (size.x / size.y) * 0.75;
  vec2 uv = shape > 1.0 ? vec2(at.x, (at.y - 0.5) / shape + 0.5) : vec2((at.x - 0.5) * shape + 0.5, at.y);
  uv = (uv - 0.5) * 0.96 + 0.5;
  uv += 0.007 * vec2(sin(time * 0.45 + uv.y * 6.0), cos(time * 0.37 + uv.x * 5.0));
  vec2 e = vec2(1.4 / 800.0, 1.4 / 600.0);
  vec3 m = 0.2 * (texture2D(map, uv).rgb
    + texture2D(map, uv + e).rgb + texture2D(map, uv - e).rgb
    + texture2D(map, uv + vec2(e.x, -e.y)).rgb + texture2D(map, uv + vec2(-e.x, e.y)).rgb);
  vec3 n = normalize(vec3((0.5 - m.rg) * 3.2, 1.0));

  vec3 key = normalize(vec3(-0.47 + aim.x, -0.60 + aim.y, 0.64));
  vec3 halfway = normalize(key + vec3(0.0, 0.25, 1.0));
  float nh = max(dot(n, halfway), 0.0);
  float b = 0.10 + 0.50 * max(dot(n, key), 0.0) + 0.46 * pow(nh, 46.0) + 0.30 * pow(nh, 12.0);
  b = b * m.b + 0.12 * pow(max(dot(n, normalize(vec3(0.80, 0.25, 0.55))), 0.0), 6.0);
  vec2 far = (at - vec2(0.5, 0.45)) / 0.8;
  b *= 1.06 - 0.30 * min(dot(far, far), 1.4);
  // Quieter where the words are: on the left, or at the top of a phone.
  float words = size.x > size.y ? 1.0 - smoothstep(0.28, 0.62, at.x) : 1.0 - smoothstep(0.38, 0.6, at.y);
  b = mix(b, min(b, 0.62) * 0.74, words);

  // A new colour rolls over the cloth from the upper left, with a glint at its edge.
  float reach = at.x * 0.6 + at.y * 0.4 + (0.9 - m.b) * 0.25;
  float front = turn * 1.35;
  float moving = step(0.001, turn) * step(turn, 0.999);
  b += moving * 0.30 * exp(-pow((front - 0.12 - reach) / 0.09, 2.0));
  vec3 c = mix(from, to, smoothstep(reach, reach + 0.22, front));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  gl_FragColor = vec4(tone(min(b, 1.1), c) + grain * 0.022, 1.0);
}`

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)

function start(canvas) {
  // Without a graphics card the processor would have to draw every frame, which makes the whole page slow.
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  if (!gl) return null
  // Some browsers hand out a pretend graphics card that is really the processor; its name tells.
  const card = gl.getExtension('WEBGL_debug_renderer_info')
  if (card && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(card.UNMASKED_RENDERER_WEBGL))) {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return null
  }
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const place = gl.getAttribLocation(program, 'p')
  gl.enableVertexAttribArray(place)
  gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0)
  const at = Object.fromEntries(['size', 'aim', 'time', 'turn', 'from', 'to'].map((name) => [name, gl.getUniformLocation(program, name)]))
  return { gl, at }
}

export function Satin({ color }) {
  const ref = useRef(null)
  const cloth = useRef({ from: color, to: color, turn: 1 })

  useEffect(() => {
    const state = cloth.current
    if (state.to === color) return
    state.from = state.to
    state.to = color
    state.turn = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 0
    state.wake?.()
  }, [color])

  useEffect(() => {
    const canvas = ref.current
    const state = cloth.current
    const made = start(canvas)
    if (!made) return undefined
    const { gl, at } = made
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let last = 0
    let seen = true
    let ready = false
    let gone = false
    let frames = 0
    let slow = 0
    const aim = { x: 0, y: 0, wantX: 0, wantY: 0 }

    const draw = (now = performance.now()) => {
      if (!ready) return
      gl.uniform2f(at.size, canvas.width, canvas.height)
      gl.uniform2f(at.aim, aim.x, aim.y)
      gl.uniform1f(at.time, calm.matches ? 0 : now / 1000)
      gl.uniform1f(at.turn, state.turn)
      gl.uniform3fv(at.from, rgb(state.from))
      gl.uniform3fv(at.to, rgb(state.to))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const loop = (now) => {
      if (now - last < 30) {
        frame = requestAnimationFrame(loop)
        return
      }
      const gap = Math.min(now - last, 100)
      last = now
      // On a weak computer the cloth lies still and only moves to change colour.
      if (frames < 40) {
        frames += 1
        if (gap > 70) slow += 1
      }
      if (slow < 12 || state.turn < 1) frame = requestAnimationFrame(loop)
      state.turn = Math.min(1, state.turn + gap / 1100)
      aim.x += (aim.wantX - aim.x) * 0.06
      aim.y += (aim.wantY - aim.y) * 0.06
      draw(now)
    }
    const run = () => {
      cancelAnimationFrame(frame)
      if (seen && ready && !calm.matches) frame = requestAnimationFrame(loop)
      else draw()
    }
    state.wake = run
    const resize = new ResizeObserver(() => {
      const scale = Math.min(window.devicePixelRatio || 1, 1.25) * 0.8
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale))
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale))
      gl.viewport(0, 0, canvas.width, canvas.height)
      draw()
    })
    const watch = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; run() })
    const point = (event) => {
      if (event.pointerType === 'touch') return
      aim.wantX = (event.clientX / window.innerWidth - 0.35) * 0.7
      aim.wantY = (event.clientY / window.innerHeight - 0.35) * 0.5
    }

    const picture = new Image()
    picture.src = MAP
    picture.decode().then(() => {
      if (gone) return
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture)
      for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) {
        gl.texParameteri(gl.TEXTURE_2D, name, value)
      }
      ready = true
      run()
      canvas.dataset.ready = ''
    }).catch(() => {})

    resize.observe(canvas)
    watch.observe(canvas)
    calm.addEventListener('change', run)
    window.addEventListener('pointermove', point, { passive: true })
    return () => {
      gone = true
      state.wake = undefined
      cancelAnimationFrame(frame)
      resize.disconnect()
      watch.disconnect()
      calm.removeEventListener('change', run)
      window.removeEventListener('pointermove', point)
    }
  }, [])

  return (
    <div className="satin satin-live" style={{ '--c': color }} aria-hidden="true">
      <canvas ref={ref} />
    </div>
  )
}
