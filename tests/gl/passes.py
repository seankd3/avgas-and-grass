"""Runs recorded shader passes on a real OpenGL ES 3 context, with no window.

Reads a job as JSON on stdin and writes the requested pixels as JSON.
Exits with 77 when this computer has no such context.
"""
import base64, ctypes as C, ctypes.util, json, sys
from array import array

def load(name):
    found = ctypes.util.find_library(name)
    if not found:
        sys.exit(77)
    return C.CDLL(found)

egl, gl = load('EGL'), load('GLESv2')
P, I, U, F = C.c_void_p, C.c_int, C.c_uint, C.c_float
def fn(lib, name, result, *args):
    f = getattr(lib, name)
    f.restype, f.argtypes = result, args
    return f

fn(egl, 'eglGetProcAddress', P, C.c_char_p)
address = egl.eglGetProcAddress(b'eglGetPlatformDisplayEXT')
if not address:
    sys.exit(77)
display = C.CFUNCTYPE(P, U, P, P)(address)(0x31DD, None, None)  # surfaceless
if not display or not fn(egl, 'eglInitialize', U, P, P, P)(display, None, None):
    sys.exit(77)
fn(egl, 'eglBindAPI', U, U)(0x30A0)
config, found = P(), I()
fn(egl, 'eglChooseConfig', U, P, P, P, I, P)(display, (I * 3)(0x3040, 0x40, 0x3038), C.byref(config), 1, C.byref(found))
context = fn(egl, 'eglCreateContext', P, P, P, P, P)(display, config, None, (I * 3)(0x3098, 3, 0x3038))
if not context or not fn(egl, 'eglMakeCurrent', U, P, P, P, P)(display, None, None, context):
    sys.exit(77)
fn(gl, 'glGetString', C.c_char_p, U)
if b'GL_EXT_color_buffer_float' not in (gl.glGetString(0x1F03) or b''):
    sys.exit(77)

fn(gl, 'glTexImage2D', None, U, I, I, I, I, I, U, U, P)
fn(gl, 'glReadPixels', None, I, I, I, I, U, U, P)
fn(gl, 'glShaderSource', None, U, I, P, P)
fn(gl, 'glUniform1f', None, I, F)
fn(gl, 'glUniform2f', None, I, F, F)

RGBA, RG, RED, FLOAT, HALF = 0x1908, 0x8227, 0x1903, 0x1406, 0x140B
stored = {(RGBA, FLOAT): 0x8814, (RG, FLOAT): 0x8230, (RED, FLOAT): 0x822E,
          (RGBA, HALF): 0x881A, (RG, HALF): 0x822F, (RED, HALF): 0x822D}
names = {'rgba': RGBA, 'rg': RG, 'red': RED}
job = json.load(sys.stdin)
textures = {}

def make(t):
    name = U()
    gl.glGenTextures(1, C.byref(name))
    gl.glBindTexture(0x0DE1, name)
    kind = names[t['format']], HALF if t['half'] else FLOAT
    pixels = None
    if t.get('data'):
        pixels = base64.b64decode(t['data'])
    else:
        pixels = bytes(t['width'] ** 2 * 16)
    # The driver converts full floats on the way into a half-float map.
    gl.glTexImage2D(0x0DE1, 0, stored[kind], t['width'], t['width'], 0, kind[0], FLOAT, pixels)
    smooth = 0x2601 if t['linear'] else 0x2600
    for key, value in ((0x2800, smooth), (0x2801, smooth), (0x2802, 0x2901), (0x2803, 0x2901)):
        gl.glTexParameteri(0x0DE1, key, value)
    textures[t['id']] = name.value, t['width']

for t in job['textures']:
    make(t)

def shader(kind, source):
    s = gl.glCreateShader(kind)
    text = C.c_char_p(source.encode())
    gl.glShaderSource(s, 1, C.byref(text), None)
    gl.glCompileShader(s)
    ok = I()
    gl.glGetShaderiv(s, 0x8B81, C.byref(ok))
    if not ok.value:
        log = C.create_string_buffer(4096)
        gl.glGetShaderInfoLog(s, 4096, None, log)
        sys.exit(log.value.decode())
    return s

corners = '''#version 300 es
void main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0.,1.);}'''
programs = []
for source in job['programs']:
    p = gl.glCreateProgram()
    for s in (shader(0x8B31, corners), shader(0x8B30, source)):
        gl.glAttachShader(p, s)
    gl.glLinkProgram(p)
    programs.append(p)

frame = U()
gl.glGenFramebuffers(1, C.byref(frame))
gl.glBindFramebuffer(0x8D40, frame)
def attach(ids):
    for i in range(3):
        gl.glFramebufferTexture2D(0x8D40, 0x8CE0 + i, 0x0DE1, textures[ids[i]][0] if i < len(ids) else 0, 0)
    gl.glDrawBuffers(len(ids), (U * len(ids))(*(0x8CE0 + i for i in range(len(ids)))))
    size = textures[ids[0]][1]
    gl.glViewport(0, 0, size, size)
    return size

for d in job['draws']:
    p = programs[d['program']]
    gl.glUseProgram(p)
    attach(d['target'])
    unit = 0
    for name, value in d['uniforms'].items():
        at = gl.glGetUniformLocation(p, name.encode())
        if at < 0:
            continue
        if 'texture' in value:
            gl.glActiveTexture(0x84C0 + unit)
            gl.glBindTexture(0x0DE1, textures[value['texture']][0])
            gl.glUniform1i(at, unit)
            unit += 1
        elif 'int' in value:
            gl.glUniform1i(at, value['int'])
        elif len(value['float']) == 2:
            gl.glUniform2f(at, *value['float'])
        else:
            gl.glUniform1f(at, *value['float'])
    gl.glDrawArrays(4, 0, 3)

out = {}
for i in job['reads']:
    size = attach([i])
    pixels = (F * (size * size * 4))()
    gl.glReadPixels(0, 0, size, size, RGBA, FLOAT, pixels)
    out[i] = base64.b64encode(bytes(pixels)).decode()
error = gl.glGetError()
if error:
    sys.exit(f'OpenGL error {error:#x}')
json.dump({'device': gl.glGetString(0x1F01).decode(), 'pixels': out}, sys.stdout)
