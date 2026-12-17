// Atmosphere: replaces three.js's flat distance fog with haze that thickens exponentially with
// distance and glows warm towards the sun (aerial perspective). Must be imported before any
// material compiles.
import * as THREE from 'three';

const C = THREE.ShaderChunk;
// lit shaders declare the directional light array; mark them so the fog can use the sun
C.lights_pars_begin = '#define HAZE_LIT\n' + C.lights_pars_begin;
C.fog_pars_vertex = C.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogView;');
C.fog_vertex = C.fog_vertex.replace('vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogView = mvPosition.xyz;');
C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogView;');
C.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		// haze builds up gradually from a quarter of the fog distance, and fully hides the far edge
		float fogX = max( vFogDepth - fogNear * 0.25, 0.0 ) / max( fogFar - fogNear * 0.25, 1.0 );
		float fogFactor = 1.0 - exp( - ( fogX * 0.4 + fogX * fogX * 3.6 ) );
	#endif
	vec3 hazeCol = fogColor;
	#if defined( HAZE_LIT ) && NUM_DIR_LIGHTS > 0
		// sunlight scattering in the haze: brighter and warmer looking towards the sun
		float sunAmt = max( dot( normalize( vFogView ), directionalLights[ 0 ].direction ), 0.0 );
		hazeCol += directionalLights[ 0 ].color * ( pow( sunAmt, 6.0 ) * 0.1 + pow( sunAmt, 48.0 ) * 0.12 );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, hazeCol, fogFactor );
#endif
`;
