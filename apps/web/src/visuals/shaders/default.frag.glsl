#version 300 es
precision highp float;

uniform float u_time;
uniform float u_bass;
uniform float u_mid;
uniform float u_treble;
uniform vec2 u_resolution;

out vec4 fragColor;

// TODO(visuals): implement audio-reactive PrismDAW fragment shader presets

void main() {
  vec2 uv = gl_FragCoord.xy / max(u_resolution, vec2(1.0));
  vec3 baseColor = vec3(0.08 + u_bass * 0.25, 0.1 + u_mid * 0.25, 0.18 + u_treble * 0.35);
  float pulse = 0.5 + 0.5 * sin(u_time + uv.x * 3.14159);
  fragColor = vec4(baseColor * pulse, 1.0);
}
