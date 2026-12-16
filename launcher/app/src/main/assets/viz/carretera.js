// Escena «Carretera» (E3, 15 dic 2026): el Honda City de Wilo visto desde atrás,
// la carretera corre a los km/h reales (GPS, los manda el launcher con
// window.vizEstado), los edificios de los lados suben y bajan con la música
// (como «Ciudad» de la radio) y en cada golpe pasan ráfagas de luz.
// De día claro y de noche oscura (Tanizaki: noche de pocos puntos de luz).
// Es el único visualizador con velocímetro. Corre a 30 cuadros por segundo.

export function buildCarretera(estado) {
  return [{
    name: 'Carretera', fps: 30, velocimetro: true, create({ THREE, renderer, A, mobile }) {
      renderer.toneMapping = THREE.NoToneMapping;
      const scene = new THREE.Scene();
      const DIA = { cielo: new THREE.Color(0x6db9f0), asfalto: new THREE.Color(0x5d636e), linea: new THREE.Color(0xffffff) };
      const CREPUSCULO = new THREE.Color(0xf08a4b);
      const NOCHE = { cielo: new THREE.Color(0x14052e), asfalto: new THREE.Color(0x120e1e), linea: new THREE.Color(0x3de8ff) };
      const cielo = new THREE.Color(), tmpC = new THREE.Color();
      scene.background = cielo;
      scene.fog = new THREE.Fog(cielo, 40, 230);

      const cam = new THREE.PerspectiveCamera(50, 16 / 9, 1.5, 400);
      cam.position.set(0, 2.3, 6.4);
      cam.lookAt(0, 1.3, -12);

      // ---- Carretera: un plano largo; las rayas se desplazan con la distancia recorrida ----
      const LARGO = 420;
      const roadU = {
        uOff: { value: 0 }, uAsf: { value: new THREE.Color() }, uLin: { value: new THREE.Color() },
        uNoche: { value: 0 }, uKick: { value: 0 }, uFogC: { value: cielo }, uFogN: { value: 40 }, uFogF: { value: 230 },
        uCurva: { value: 0 },
      };
      const road = new THREE.Mesh(new THREE.PlaneGeometry(14, LARGO, 1, 160), new THREE.ShaderMaterial({
        uniforms: roadU,
        vertexShader: `uniform float uCurva; varying vec2 vP; varying float vD;
          void main(){ vec4 w=modelMatrix*vec4(position,1.0); vP=w.xz; float d=min(w.z,0.0); w.x+=uCurva*d*d; vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
        fragmentShader: `uniform float uCurva,uOff,uNoche,uKick,uFogN,uFogF; uniform vec3 uAsf,uLin,uFogC; varying vec2 vP; varying float vD;
          float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
          void main(){
            float x=abs(vP.x+1.8), z=vP.y-uOff;
            vec3 c=uAsf*(0.93+0.07*h(floor(vP*vec2(6.0,3.0)+vec2(0.0,floor(uOff*3.0)))));
            float borde=step(x,3.75)*step(3.55,x);
            float centro=step(x,0.08)*step(0.55,fract(z/9.0));
            c=mix(c,uLin,borde);
            c=mix(c,mix(uLin,vec3(1.0,0.15,0.75),uNoche),centro);
            c+=vec3(0.0,0.5,0.7)*uNoche*borde*(0.4+uKick*0.6);
            c=mix(c,uAsf*0.7,step(3.75,x));
            // luz de los faros del coche que va atrás de la cámara, solo de noche
            float faro=exp(-pow(vP.x*0.32,2.0))*exp(-pow((vP.y+6.0)*0.08,2.0));
            c+=vec3(0.35,0.32,0.26)*faro*uNoche*0.25;
            float f=smoothstep(uFogN,uFogF,vD);
            gl_FragColor=vec4(mix(c,uFogC,f),1.0);
            #include <colorspace_fragment>
          }`,
      }));
      road.rotation.x = -Math.PI / 2;
      road.position.set(-1.8, 0, -LARGO / 2 + 12);
      // banquetas y suelo a los lados
      const suelo = new THREE.Mesh(new THREE.PlaneGeometry(200, LARGO), new THREE.MeshBasicMaterial({ color: 0x9fd07a }));
      suelo.rotation.x = -Math.PI / 2; suelo.position.set(0, -0.02, -LARGO / 2 + 12);
      scene.add(suelo);
      const SUELO_DIA = new THREE.Color(0x9fd07a), SUELO_NOCHE = new THREE.Color(0x0a0614);
      scene.add(road);

      // ---- Edificios a los lados: alturas al ritmo de la música ----
      const POR_LADO = mobile ? 34 : 48, N = POR_LADO * 2, TRAMO = 260;
      const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
      const semilla = new Float32Array(N), banda = new Float32Array(N);
      geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(semilla, 1));
      geo.setAttribute('aLvl', new THREE.InstancedBufferAttribute(banda, 1));
      const dims = new Float32Array(N * 3);
      geo.setAttribute('aDim', new THREE.InstancedBufferAttribute(dims, 3));
      const bU = { uNoche: { value: 0 }, uKick: { value: 0 }, uT: { value: 0 }, uFogC: { value: cielo }, uFogN: { value: 40 }, uFogF: { value: 230 } };
      const edif = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
        uniforms: bU,
        vertexShader: `attribute float aSeed,aLvl; attribute vec3 aDim; varying vec3 vL; varying vec3 vN; varying vec3 vM; varying float vD,vS,vV;
          void main(){ vS=aSeed; vV=aLvl; vL=position; vN=normal; vM=position*aDim;
            vec4 w=modelMatrix*instanceMatrix*vec4(position,1.0); vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
        fragmentShader: `uniform float uNoche,uKick,uT,uFogN,uFogF; uniform vec3 uFogC; varying vec3 vL; varying vec3 vN; varying vec3 vM; varying float vD,vS,vV;
          float h(vec2 p){ vec3 q=fract(vec3(mod(p,127.0).xyx)*0.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
          void main(){
            float sd=floor(vS*1024.0+0.5)/1024.0; // la semilla llega interpolada: se redondea para que no parpadee por precision
            float pi=floor(sd*5.0);
            vec3 dia=pi<1.0?vec3(0.93,0.52,0.36):pi<2.0?vec3(0.97,0.78,0.38):pi<3.0?vec3(0.30,0.66,0.70):pi<4.0?vec3(0.92,0.46,0.58):vec3(0.50,0.58,0.88);
            dia*=(0.78+0.22*abs(vN.x))*(0.9+0.1*vL.y);
            vec3 noche=mix(vec3(0.03,0.015,0.07),vec3(0.015,0.03,0.09),sd);
            vec3 c=mix(dia,noche,uNoche);
            if(abs(vN.y)<0.5){
              // las ventanas se miden en metros (u a lo largo de la cara, v de altura): no se estiran con el tamano
              float u=abs(vN.x)>0.5?vM.z:vM.x;
              float v=vM.y;
              vec2 cel=vec2(floor(u/2.4+sd*9.0),floor(v/3.2));
              vec2 fr=vec2(fract(u/2.4+sd*9.0),fract(v/3.2));
              float ven=step(0.2,fr.x)*step(fr.x,0.8)*step(0.22,fr.y)*step(fr.y,0.78);
              ven*=1.0-smoothstep(70.0,150.0,vD);
              float hh=h(cel+sd*53.0);
              float encendida=step(0.55-vV*0.35,hh);
              float pc=h(cel*1.7+sd*11.0);
              vec3 neon=pc<0.3?vec3(0.1,0.95,1.0):pc<0.55?vec3(1.0,0.1,0.7):pc<0.75?vec3(0.7,0.35,1.0):vec3(1.0,0.7,0.2);
              c=mix(c,c*0.35+vec3(0.10,0.20,0.32),ven*(1.0-uNoche));          // de dia: vidrio
              c+=neon*ven*encendida*uNoche*(0.32+vV*vV*0.8+uKick*0.12);       // de noche: ventanas de neon
              // franjas de neon horizontales (carteles) en algunos pisos
              float banda=step(0.82,h(vec2(floor(v/9.0),sd*40.0)))*step(fract(v/9.0),0.07);
              vec3 nb=sd<0.5?vec3(1.0,0.1,0.7):vec3(0.1,0.9,1.0);
              c+=nb*banda*uNoche*(0.8+vV*0.7);
              // aristas verticales de neon en las esquinas
              float ar=step(0.4,abs(vL.x))*step(0.4,abs(vL.z));
              c+=mix(vec3(0.1,0.9,1.0),vec3(1.0,0.1,0.7),sd)*ar*uNoche*(0.35+vV*0.45);
              // borde de arriba que se enciende con el nivel
              float tope=smoothstep(0.93,1.0,vL.y);
              vec3 acento=mix(vec3(0.95,0.55,0.25),vec3(1.0,0.35,0.55),sd);
              vec3 acentoN=mix(vec3(0.1,0.95,1.0),vec3(1.0,0.1,0.75),step(0.5,sd));
              c=mix(c,mix(acento,acentoN,uNoche),tope*(0.25+vV*0.9+uKick*0.4)*mix(0.6,1.0,uNoche));
            }
            float f=smoothstep(uFogN,uFogF,vD);
            gl_FragColor=vec4(mix(c,uFogC,f),1.0);
            #include <colorspace_fragment>
          }`,
      }), N);
      edif.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      edif.frustumCulled = false;
      scene.add(edif);
      const bx = new Float32Array(N), bz0 = new Float32Array(N), bw = new Float32Array(N), bd = new Float32Array(N), bh = new Float32Array(N), bnd = new Uint8Array(N), suave = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const lado = i < POR_LADO ? -1 : 1;
        const k = i % POR_LADO;
        semilla[i] = Math.random();
        bw[i] = 5 + Math.random() * 7; bd[i] = 3.6 + Math.random() * 1.4; // fondo menor que el espacio entre edificios: nunca se traslapan (se veia parpadeo por caras encimadas)
        bx[i] = -1.8 + lado * (8 + bw[i] / 2 + Math.random() * 6);
        bz0[i] = (k / POR_LADO) * TRAMO + Math.random() * 0.2;
        bh[i] = 7 + Math.random() * 18 * (Math.random() < 0.2 ? 1.8 : 1);
        bnd[i] = Math.floor(Math.random() * 200) + 6;
      }

      // ---- Coche: la misma imagen del launcher, de día o de noche ----
      const carga = new THREE.TextureLoader();
      const texDia = carga.load('../coche/honda_city.png'), texNoche = carga.load('../coche/honda_city_noche.png');
      texDia.colorSpace = texNoche.colorSpace = THREE.SRGBColorSpace;
      const ANCHO = 2.0, ALTO = ANCHO * 457 / 516;
      const coche = new THREE.Mesh(new THREE.PlaneGeometry(ANCHO, ALTO), new THREE.MeshBasicMaterial({ map: texDia, transparent: true, fog: false, depthWrite: false }));
      coche.position.set(0, ALTO / 2 - 0.02, 0);
      coche.renderOrder = 3;
      scene.add(coche);
      // sombra suave bajo el coche
      const lienzo = document.createElement('canvas'); lienzo.width = lienzo.height = 128;
      const g2 = lienzo.getContext('2d'), grad = g2.createRadialGradient(64, 64, 6, 64, 64, 64);
      grad.addColorStop(0, 'rgba(0,0,0,0.85)'); grad.addColorStop(0.55, 'rgba(0,0,0,0.35)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
      g2.fillStyle = grad; g2.fillRect(0, 0, 128, 128);
      const sombra = new THREE.Mesh(new THREE.PlaneGeometry(ANCHO * 1.35, 1.6), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(lienzo), transparent: true, depthWrite: false, fog: false }));
      sombra.rotation.x = -Math.PI / 2; sombra.position.set(0, 0.01, -0.35); sombra.renderOrder = 2;
      scene.add(sombra);
      // reflejo rojo de las calaveras en el asfalto, solo de noche
      const lienzoR = document.createElement('canvas'); lienzoR.width = lienzoR.height = 64;
      const g3 = lienzoR.getContext('2d'), gr3 = g3.createRadialGradient(32, 32, 2, 32, 32, 32);
      gr3.addColorStop(0, 'rgba(255,40,30,0.9)'); gr3.addColorStop(1, 'rgba(255,0,0,0)');
      g3.fillStyle = gr3; g3.fillRect(0, 0, 64, 64);
      const reflejo = new THREE.Mesh(new THREE.PlaneGeometry(ANCHO * 1.5, 2.2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(lienzoR), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0 }));
      reflejo.rotation.x = -Math.PI / 2; reflejo.position.set(0, 0.015, 1.2); reflejo.renderOrder = 2;
      scene.add(reflejo);

      // ---- Ráfagas de luz: estelas que pasan a los lados en cada golpe ----
      const RN = mobile ? 48 : 80;
      const rPos = new Float32Array(RN * 6), rCol = new Float32Array(RN * 6);
      const rx = new Float32Array(RN), ry = new Float32Array(RN), rz = new Float32Array(RN), rl = new Float32Array(RN), rv = new Float32Array(RN), rc = new Float32Array(RN * 3);
      for (let i = 0; i < RN; i++) rz[i] = 999;
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
      rGeo.setAttribute('color', new THREE.BufferAttribute(rCol, 3));
      const rafagas = new THREE.LineSegments(rGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      rafagas.frustumCulled = false; rafagas.renderOrder = 1;
      scene.add(rafagas);
      let ri = 0;
      const PALETA = [[1.0, 0.1, 0.7], [0.1, 0.9, 1.0], [0.65, 0.3, 1.0], [1.0, 0.75, 0.25]];
      const soltarRafaga = (fuerza) => {
        const p = PALETA[Math.floor(Math.random() * PALETA.length)];
        const lado = Math.random() < 0.5 ? -1 : 1;
        rx[ri] = -1.8 + lado * (4.2 + Math.random() * 3.5); ry[ri] = 0.4 + Math.random() * (2 + fuerza * 5);
        rz[ri] = -160 - Math.random() * 60; rl[ri] = 6 + Math.random() * 12; rv[ri] = 70 + Math.random() * 60;
        rc[ri * 3] = p[0]; rc[ri * 3 + 1] = p[1]; rc[ri * 3 + 2] = p[2];
        ri = (ri + 1) % RN;
      };

      const m4 = new THREE.Matrix4(), q0 = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3();
      let curva = 0, giro = 0;
      const VISUAL = 2.6; // la escena corre mas rapido que la real para que se note el cambio de velocidad
      let dist = 0, vel = 0, noche = estado.oscuro ? 1 : 0, ultimoGolpe = 0, balanceo = 0;
      return {
        update(dt, t) {
          // velocidad real, suavizada para que no brinque con cada lectura del GPS
          vel += (estado.kmh / 3.6 - vel) * (1 - Math.exp(-dt / 0.5));
          dist += vel * VISUAL * dt;
          // curva: el volante del CAN si llega (instantaneo, sirve despacio); si no, el rumbo del GPS
          let objetivo;
          if (estado.volante !== null) {
            objetivo = estado.volante * 0.0045 * Math.min(1, 0.3 + vel / 8);
          } else {
            giro += ((estado.giro || 0) - giro) * (1 - Math.exp(-dt / 0.6));
            const k = vel > 2 ? (giro * Math.PI / 180) / vel : 0;
            objetivo = Math.max(-0.006, Math.min(0.006, k / 2));
          }
          curva += (objetivo - curva) * (1 - Math.exp(-dt / 0.3));
          roadU.uCurva.value = curva;
          noche += (((estado.luz === null || estado.luz === undefined) ? (estado.oscuro ? 1 : 0) : 1 - estado.luz) - noche) * (1 - Math.exp(-dt / 1.5));

          cielo.copy(DIA.cielo).lerp(NOCHE.cielo, noche);
          cielo.lerp(CREPUSCULO, Math.max(0, 4 * noche * (1 - noche) - 0.1) * 0.7); // amanecer y atardecer naranjas
          tmpC.copy(cielo).lerp(new THREE.Color(0x6a0f7a), noche * A.bass * 0.4);
          scene.background = tmpC; scene.fog.color.copy(tmpC);
          roadU.uOff.value = dist; roadU.uNoche.value = noche; roadU.uKick.value = A.kick;
          roadU.uAsf.value.copy(DIA.asfalto).lerp(NOCHE.asfalto, noche);
          roadU.uLin.value.copy(DIA.linea).lerp(NOCHE.linea, noche);
          suelo.material.color.copy(SUELO_DIA).lerp(SUELO_NOCHE, noche);
          roadU.uFogC.value = tmpC; bU.uFogC.value = tmpC;
          bU.uNoche.value = noche; bU.uKick.value = A.kick; bU.uT.value = t;

          for (let i = 0; i < N; i++) {
            let z = ((bz0[i] + dist) % TRAMO) - TRAMO + 14;
            const v = A.spec[bnd[i]] || 0;
            suave[i] += (v - suave[i]) * (1 - Math.exp(-dt / 0.12));
            const alto = bh[i] * (0.45 + Math.pow(suave[i], 1.4) * 1.5);
            const dz = Math.min(z, 0);
            m4.compose(pv.set(bx[i] + curva * dz * dz, 0, z), q0, sv.set(bw[i], alto, bd[i]));
            edif.setMatrixAt(i, m4);
            dims[i * 3] = bw[i]; dims[i * 3 + 1] = alto; dims[i * 3 + 2] = bd[i];
            banda[i] = suave[i];
          }
          edif.instanceMatrix.needsUpdate = true; geo.attributes.aLvl.needsUpdate = true; geo.attributes.aDim.needsUpdate = true;

          if (A.kick > 0.99 && t - ultimoGolpe > 0.12) { ultimoGolpe = t; const n = 2 + Math.floor(A.energy * 4); for (let k = 0; k < n; k++) soltarRafaga(A.level); }
          if (Math.random() < dt * (0.6 + vel * 0.05)) soltarRafaga(0.2);
          const brillo = 0.35 + noche * 0.65;
          for (let i = 0; i < RN; i++) {
            if (rz[i] < 50) rz[i] += (rv[i] + vel * VISUAL) * dt;
            const z = rz[i];
            if (z > 12) { rPos.fill(0, i * 6, i * 6 + 6); rCol.fill(0, i * 6, i * 6 + 6); continue; }
            const d1 = Math.min(z, 0), d2 = Math.min(z - rl[i], 0);
            rPos.set([rx[i] + curva * d1 * d1, ry[i], z, rx[i] + curva * d2 * d2, ry[i], z - rl[i]], i * 6);
            const a = Math.min(1, (z + 220) / 60) * brillo;
            rCol.set([rc[i * 3] * a, rc[i * 3 + 1] * a, rc[i * 3 + 2] * a, 0, 0, 0], i * 6);
          }
          rGeo.attributes.position.needsUpdate = true; rGeo.attributes.color.needsUpdate = true;

          coche.material.map = noche > 0.5 ? texNoche : texDia;
          // el coche vibra apenas con el bajo y se mece un poco al ir rápido
          balanceo += dt * (0.8 + vel * 0.05);
          coche.position.y = ALTO / 2 - 0.02 + A.kick * 0.015 + Math.sin(balanceo * 7) * Math.min(vel, 30) * 0.0004;
          coche.position.x = Math.sin(balanceo * 0.7) * Math.min(vel, 30) * 0.002;
          sombra.material.opacity = 0.9 - noche * 0.35;
          reflejo.material.opacity = noche * (0.35 + A.bass * 0.25);

          const I = A.input || { yaw: 0, pitch: 0 };
          cam.position.set(Math.sin(I.yaw) * 1.5, 2.3 + I.pitch * 1.2, 6.4);
          cam.lookAt(curva * 144 * 0.6, 1.3, -12);
          coche.rotation.z = -curva * 12;
          renderer.render(scene, cam);
        },
        resize(w, h) {
          cam.aspect = w / h;
          cam.fov = w < h ? 70 : 50;
          cam.updateProjectionMatrix();
        },
        dispose() {
          scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
          texDia.dispose(); texNoche.dispose();
        },
      };
    },
  }];
}
