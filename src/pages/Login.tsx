import { useState, useEffect, useRef, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

const STYLES = `
@import url('https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&family=Poppins:wght@300;400;500&display=swap');
*{box-sizing:border-box;margin:0;padding:0}

@keyframes shimmer  { 0%{background-position:-200% center} 100%{background-position:200% center} }
@keyframes sweep    { 0%{background-position:-200% 0} 100%{background-position:200% 0} }
@keyframes grain    { 0%,100%{transform:translate(0,0)} 20%{transform:translate(-2%,-3%)} 40%{transform:translate(3%,-1%)} 60%{transform:translate(-1%,2%)} 80%{transform:translate(2%,3%)} }
@keyframes fadeUp   { from{opacity:0;transform:translateY(20px)} to{opacity:1;transform:translateY(0)} }
@keyframes slideInRight  { from{transform:translateX(102%)} to{transform:translateX(0)} }
@keyframes slideOutRight { from{transform:translateX(0)} to{transform:translateX(102%)} }
@keyframes dividerIn  { from{opacity:0;transform:scaleY(0)} to{opacity:1;transform:scaleY(1)} }
@keyframes dividerOut { from{opacity:1;transform:scaleY(1)} to{opacity:0;transform:scaleY(0)} }
@keyframes panelGlow { 0%,100%{opacity:0.4;transform:translate(-50%,-50%) scale(1)} 50%{opacity:0.7;transform:translate(-50%,-50%) scale(1.15)} }
@keyframes accentDrift { 0%{transform:translate(0,0) rotate(0deg)} 33%{transform:translate(30px,-20px) rotate(120deg)} 66%{transform:translate(-20px,30px) rotate(240deg)} 100%{transform:translate(0,0) rotate(360deg)} }
@keyframes topShimmer { 0%{background-position:-200% 0} 100%{background-position:200% 0} }

input::placeholder { color: rgba(245,244,240,0.2) !important; }
`;

/* ── Silk canvas ── */
function SilkBg({ blurred }: { blurred: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const ctx = c.getContext("2d")!;
    let w: number, h: number, anim: number, offscreen: HTMLCanvasElement, octx: CanvasRenderingContext2D;
    const SCALE = 4;
    const resize = () => {
      w = c.width = window.innerWidth; h = c.height = window.innerHeight;
      offscreen = document.createElement("canvas");
      offscreen.width = Math.ceil(w/SCALE); offscreen.height = Math.ceil(h/SCALE);
      octx = offscreen.getContext("2d")!;
    };
    resize(); window.addEventListener("resize", resize);
    const waves = [
      {angle:-0.52,freq:0.018,speed:0.22,phase:0.00,amp:1.00},
      {angle:-0.52,freq:0.030,speed:0.18,phase:1.80,amp:0.55},
      {angle:-0.52,freq:0.009,speed:0.14,phase:3.60,amp:0.70},
      {angle:-0.52,freq:0.048,speed:0.26,phase:0.90,amp:0.30},
      {angle: 0.28,freq:0.012,speed:0.10,phase:2.40,amp:0.40},
      {angle: 0.28,freq:0.024,speed:0.16,phase:5.10,amp:0.20},
    ];
    const wsc = waves.map(wv=>({cos:Math.cos(wv.angle),sin:Math.sin(wv.angle)}));
    const t0 = performance.now();
    function draw(now: number) {
      const t=(now-t0)*0.001, ow=offscreen.width, oh=offscreen.height;
      const imgData=octx.createImageData(ow,oh), data=imgData.data;
      for(let py=0;py<oh;py++) for(let px=0;px<ow;px++){
        const wx=px*SCALE, wy=py*SCALE; let acc=0;
        for(let i=0;i<waves.length;i++){
          const wv=waves[i],sc=wsc[i],proj=wx*sc.cos+wy*sc.sin;
          acc+=wv.amp*(0.5+0.5*Math.sin(proj*wv.freq+t*wv.speed+wv.phase));
        }
        const lum=10+Math.round(Math.pow(acc/waves.length,1.6)*32);
        const idx=(py*ow+px)*4; data[idx]=data[idx+1]=data[idx+2]=lum; data[idx+3]=255;
      }
      octx.putImageData(imgData,0,0);
      ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality="high";
      ctx.drawImage(offscreen,0,0,w,h); anim=requestAnimationFrame(draw);
    }
    anim=requestAnimationFrame(draw);
    return ()=>{cancelAnimationFrame(anim); window.removeEventListener("resize",resize);};
  },[]);

  return (
    <canvas ref={ref} style={{
      position:"fixed", inset:0, zIndex:0,
      filter: blurred ? "blur(7px) brightness(0.7)" : "blur(0px) brightness(1)",
      transform: blurred ? "scale(1.05)" : "scale(1)",
      transition: "filter 600ms cubic-bezier(.4,0,.2,1), transform 600ms cubic-bezier(.4,0,.2,1)",
    }}/>
  );
}

function Grain() {
  return (
    <div aria-hidden style={{
      position:"fixed",inset:"-50%",width:"200%",height:"200%",
      zIndex:1,pointerEvents:"none",opacity:0.035,
      backgroundImage:`url("data:image/svg+xml,%3Csvg viewBox='0 0 512 512' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.70' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
      animation:"grain 10s steps(10) infinite",
    }}/>
  );
}

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [phase, setPhase]     = useState<"idle"|"opening"|"open"|"closing">("idle");
  const [email, setEmail]     = useState("");
  const [senha, setSenha]     = useState("");
  const [showPw, setShowPw]   = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [btnHover, setBtnHover] = useState(false);
  const [ctaHover, setCtaHover] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState<string | null>(null);

  const DUR_TRANSITION = 480;
  const DUR_PANEL      = 440;
  const DUR_CLOSE      = 360;

  const openPanel = () => {
    setPhase("opening");
    setTimeout(() => setPhase("open"), DUR_TRANSITION);
  };

  const closePanel = () => {
    setPhase("closing");
    setTimeout(() => setPhase("idle"), DUR_CLOSE + 120);
  };

  const idle    = phase === "idle";
  const opening = phase === "opening";
  const open    = phase === "open";
  const closing = phase === "closing";

  const blurred  = opening || open || closing;
  const showPanel = open || opening || closing;
  const wordmarkAnchored = open || opening || closing;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { error: loginError } = await login(email.trim(), senha);

    if (loginError) {
      setError(loginError);
      setLoading(false);
    } else {
      navigate("/", { replace: true });
    }
  };

  return (
    <div style={{
      width:"100%", height:"100vh", overflow:"hidden",
      position:"relative", fontFamily:"Poppins, sans-serif",
    }}>
      <style>{STYLES}</style>
      <SilkBg blurred={blurred}/>
      <Grain/>

      {/* ══ WORDMARK ══ */}
      <div style={{
        position:"fixed",
        zIndex:3,
        top: wordmarkAnchored ? "54%" : "50%",
        left: wordmarkAnchored ? "calc((100% - 560px) / 2)" : "50%",
        transform: wordmarkAnchored ? "translate(-50%, -50%)" : "translate(-50%, -50%)",
        transition: `top ${DUR_TRANSITION}ms cubic-bezier(.16,1,.3,1), left ${DUR_TRANSITION}ms cubic-bezier(.16,1,.3,1), transform ${DUR_TRANSITION}ms cubic-bezier(.16,1,.3,1)`,
        textAlign: "center",
        pointerEvents: (opening || closing) ? "none" : "auto",
      }}>
        <h1 style={{
          fontFamily:"Outfit", fontWeight:600, fontSize:36, color:"#f5f4f0",
          letterSpacing:"0.44em", textTransform:"uppercase",
          whiteSpace:"nowrap", lineHeight:1, textIndent:"0.44em",
          animation: idle ? `fadeUp 1s cubic-bezier(.16,1,.3,1) 0.1s both` : "none",
          opacity: 1,
        }}>
          SAINT GERMAIN
        </h1>

        <div style={{
          width:"100%", height:"1px", marginTop:20,
          background:"linear-gradient(90deg,transparent,rgba(255,255,255,0.18),transparent)",
          backgroundSize:"200% 100%", animation:"sweep 6s ease-in-out infinite",
        }}/>

        <p style={{
          fontFamily:"Poppins", fontWeight:300, fontSize:13,
          color:"rgba(245,244,240,0.28)", letterSpacing:"0.26em",
          textTransform:"uppercase", marginTop:20,
          animation: idle ? `fadeUp 1s cubic-bezier(.16,1,.3,1) 0.22s both` : "none",
          opacity: wordmarkAnchored ? 0 : 1,
          transition: `opacity ${DUR_TRANSITION * 0.4}ms ease`,
        }}>
          Portal Interno
        </p>

        {/* Botão Entrar — só visível no idle */}
        <div style={{
          marginTop:52,
          opacity: wordmarkAnchored ? 0 : 1,
          transform: wordmarkAnchored ? "translateY(10px)" : "translateY(0)",
          transition:`opacity ${DUR_TRANSITION * 0.5}ms ease, transform ${DUR_TRANSITION * 0.5}ms ease`,
          pointerEvents: wordmarkAnchored ? "none" : "auto",
          display:"flex",
          justifyContent: "center",
        }}>
          <button
            onClick={openPanel}
            onMouseEnter={()=>setBtnHover(true)}
            onMouseLeave={()=>setBtnHover(false)}
            style={{
              padding:"14px 52px",
              background: btnHover ? "rgba(245,244,240,0.10)" : "rgba(245,244,240,0.05)",
              border:`1px solid ${btnHover ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.14)"}`,
              borderRadius:999, color:"#f5f4f0",
              fontFamily:"Outfit", fontSize:14, fontWeight:500,
              letterSpacing:"0.2em", textTransform:"uppercase",
              cursor:"pointer", transition:"all 240ms ease",
              backdropFilter:"blur(8px)",
              transform: btnHover ? "translateY(-1px)" : "translateY(0)",
              animation: idle ? `fadeUp 1s cubic-bezier(.16,1,.3,1) 0.34s both` : "none",
            }}>
            Entrar
          </button>
        </div>
      </div>

      {/* ══ DIVISOR VERTICAL ══ */}
      {showPanel && (
        <div style={{
          position:"fixed",
          top:0, bottom:0,
          right:"min(560px, 100%)",
          width:1, zIndex:4,
          background:"linear-gradient(180deg, transparent 0%, rgba(170,170,175,0.08) 15%, rgba(220,220,225,0.13) 45%, rgba(160,160,165,0.08) 75%, transparent 100%)",
          transformOrigin:"center center",
          animation: closing
            ? `dividerOut ${DUR_CLOSE}ms cubic-bezier(.4,0,.2,1) both`
            : `dividerIn ${DUR_PANEL}ms cubic-bezier(.16,1,.3,1) both`,
        }}/>
      )}

      {/* ══ PAINEL DE LOGIN ══ */}
      {showPanel && (
        <div style={{
          position:"fixed", top:0, right:0, bottom:0,
          width:"min(560px, 100%)",
          zIndex:10,
          animation: closing
            ? `slideOutRight ${DUR_CLOSE}ms cubic-bezier(.4,0,.2,1) both`
            : `slideInRight ${DUR_PANEL}ms cubic-bezier(.16,1,.3,1) both`,
          display:"flex", flexDirection:"column",
          padding:"0 80px",
          background:`
            radial-gradient(ellipse 120% 80% at 20% 10%, rgba(160,160,165,0.06) 0%, transparent 50%),
            radial-gradient(ellipse 100% 60% at 80% 90%, rgba(140,145,150,0.05) 0%, transparent 50%),
            linear-gradient(165deg, rgba(60,62,65,0.22) 0%, transparent 35%),
            linear-gradient(195deg, rgba(50,52,55,0.15) 0%, transparent 40%),
            linear-gradient(340deg, rgba(45,47,50,0.18) 0%, transparent 30%),
            linear-gradient(180deg, rgba(22,22,24,0.96) 0%, rgba(14,14,16,0.94) 35%, rgba(18,18,20,0.95) 65%, rgba(10,10,12,0.97) 100%)
          `,
          backdropFilter:"blur(40px) saturate(1.1)",
          boxShadow:"-60px 0 100px rgba(0,0,0,0.5), inset 1px 0 0 rgba(255,255,255,0.06)",
          overflow:"hidden",
        }}>

          {/* Ambient glow */}
          <div style={{
            position:"absolute", top:"15%", left:"30%",
            width:280, height:280, borderRadius:"50%",
            background:"radial-gradient(circle, rgba(180,180,185,0.06) 0%, transparent 70%)",
            animation:"panelGlow 8s ease-in-out infinite",
            pointerEvents:"none",
          }}/>
          <div style={{
            position:"absolute", bottom:"20%", right:"10%",
            width:200, height:200, borderRadius:"50%",
            background:"radial-gradient(circle, rgba(155,155,160,0.05) 0%, transparent 70%)",
            animation:"panelGlow 10s ease-in-out infinite 3s",
            pointerEvents:"none",
          }}/>

          {/* Top accent line */}
          <div style={{
            position:"absolute", top:0, left:0, right:0, height:1,
            background:"linear-gradient(90deg, transparent 0%, rgba(200,200,205,0.12) 20%, rgba(255,255,255,0.10) 50%, rgba(180,180,185,0.10) 80%, transparent 100%)",
            backgroundSize:"200% 100%",
            animation:"topShimmer 6s ease-in-out infinite",
          }}/>

          {/* Fechar */}
          <button
            onClick={closePanel}
            style={{
              position:"absolute", top:32, right:32,
              background:"none", border:"none", cursor:"pointer",
              color:"rgba(245,244,240,0.3)", fontSize:18, lineHeight:1,
              transition:"color 180ms", padding:4,
            }}
            onMouseEnter={e=>e.currentTarget.style.color="rgba(245,244,240,0.8)"}
            onMouseLeave={e=>e.currentTarget.style.color="rgba(245,244,240,0.3)"}
          >✕</button>

          <div style={{ margin:"auto 0", width:"100%" }}>
          <h2 style={{
            fontFamily:"Outfit", fontWeight:700, fontSize:34,
            color:"#f5f4f0", letterSpacing:"-0.01em", marginBottom:10,
          }}>Entrar</h2>
          <p style={{
            fontFamily:"Poppins", fontWeight:300, fontSize:15,
            color:"rgba(245,244,240,0.36)", marginBottom:18,
          }}>Acesse sua conta</p>

          {/* ── Aviso modo demo ── */}
          <div style={{
            marginBottom:36, padding:"12px 16px",
            background:"rgba(212,175,110,0.08)",
            border:"1px solid rgba(212,175,110,0.25)",
            borderRadius:10,
          }}>
            <p style={{
              fontFamily:"Outfit", fontWeight:600, fontSize:11,
              color:"rgba(212,175,110,0.95)", letterSpacing:"0.16em",
              textTransform:"uppercase", marginBottom:6,
            }}>● Ambiente de Demonstração</p>
            <p style={{
              fontFamily:"Poppins", fontWeight:300, fontSize:12.5,
              color:"rgba(245,244,240,0.5)", lineHeight:1.5,
            }}>
              Dados fictícios. Use <strong style={{color:"rgba(245,244,240,0.8)",fontWeight:500}}>qualquer e-mail e senha</strong> para entrar — ex.: <em>demo@sghub.com</em> / <em>demo</em>.
            </p>
          </div>

          <form onSubmit={handleSubmit} noValidate>
            {/* E-mail */}
            <div style={{marginBottom:24}}>
              <label style={{
                fontFamily:"Poppins", fontSize:12, fontWeight:500,
                color:"rgba(245,244,240,0.4)", textTransform:"uppercase",
                letterSpacing:"0.1em", display:"block", marginBottom:10,
              }}>E-mail</label>
              <input
                type="email" placeholder="seu@email.com"
                value={email} onChange={e=>setEmail(e.target.value)}
                onFocus={()=>setFocused("email")} onBlur={()=>setFocused(null)}
                style={{
                  width:"100%", padding:"15px 18px",
                  background: focused==="email" ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.04)",
                  border: focused==="email" ? "1px solid rgba(255,255,255,0.26)" : "1px solid rgba(255,255,255,0.09)",
                  borderRadius:10, color:"#f5f4f0",
                  fontFamily:"Poppins", fontWeight:400, fontSize:15,
                  outline:"none", transition:"all 200ms ease",
                }}
              />
            </div>

            {/* Senha */}
            <div style={{marginBottom:20}}>
              <label style={{
                fontFamily:"Poppins", fontSize:12, fontWeight:500,
                color:"rgba(245,244,240,0.4)", textTransform:"uppercase",
                letterSpacing:"0.1em", display:"block", marginBottom:10,
              }}>Senha</label>
              <div style={{position:"relative"}}>
                <input
                  type={showPw ? "text" : "password"} placeholder="Sua senha"
                  value={senha} onChange={e=>{setSenha(e.target.value); setError(null);}}
                  onFocus={()=>setFocused("senha")} onBlur={()=>setFocused(null)}
                  style={{
                    width:"100%", padding:"15px 48px 15px 18px",
                    background: focused==="senha" ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.04)",
                    border: focused==="senha" ? "1px solid rgba(255,255,255,0.26)" : "1px solid rgba(255,255,255,0.09)",
                    borderRadius:8, color:"#f5f4f0",
                    fontFamily:"Poppins", fontWeight:400, fontSize:13,
                    outline:"none", transition:"all 200ms ease",
                  }}
                />
                <button type="button" onClick={()=>setShowPw(!showPw)} style={{
                  position:"absolute", right:14, top:"50%", transform:"translateY(-50%)",
                  background:"none", border:"none", cursor:"pointer", padding:4,
                  color:"rgba(245,244,240,0.25)", fontSize:15, lineHeight:1, transition:"color 180ms",
                }}
                onMouseEnter={e=>e.currentTarget.style.color="rgba(245,244,240,0.65)"}
                onMouseLeave={e=>e.currentTarget.style.color="rgba(245,244,240,0.25)"}>
                  {showPw ? "◡" : "◉"}
                </button>
              </div>
            </div>

            {/* Erro */}
            {error && (
              <p style={{
                fontFamily:"Poppins", fontSize:11, fontWeight:400,
                color:"#fca5a5", marginBottom:12,
              }}>{error}</p>
            )}

            {/* Esqueceu */}
            <div style={{display:"flex", justifyContent:"flex-end", marginBottom:34}}>
              <button type="button" style={{
                fontFamily:"Poppins", fontSize:13, fontWeight:300,
                color:"rgba(245,244,240,0.28)", background:"none", border:"none",
                cursor:"pointer", transition:"color 180ms",
              }}
              onMouseEnter={e=>e.currentTarget.style.color="rgba(245,244,240,0.7)"}
              onMouseLeave={e=>e.currentTarget.style.color="rgba(245,244,240,0.28)"}>
                Esqueceu a senha?
              </button>
            </div>

            {/* CTA */}
            <button
              type="submit"
              disabled={loading}
              onMouseEnter={()=>setCtaHover(true)}
              onMouseLeave={()=>setCtaHover(false)}
              style={{
                width:"100%", padding:"16px 0",
                background: ctaHover ? "#f5f4f0" : "rgba(245,244,240,0.90)",
                color:"#080808", border:"none", borderRadius:10, cursor: loading ? "not-allowed" : "pointer",
                fontFamily:"Outfit", fontSize:15, fontWeight:600,
                letterSpacing:"0.1em", textTransform:"uppercase",
                transition:"all 240ms cubic-bezier(.34,1.4,.64,1)",
                transform: ctaHover ? "translateY(-1px)" : "translateY(0)",
                boxShadow: ctaHover ? "0 10px 28px rgba(0,0,0,0.5)" : "0 2px 10px rgba(0,0,0,0.3)",
                position:"relative", overflow:"hidden",
                opacity: loading ? 0.6 : 1,
              }}>
              <div style={{
                position:"absolute", inset:0,
                background:"linear-gradient(90deg,transparent 0%,rgba(255,255,255,0.3) 50%,transparent 100%)",
                backgroundSize:"200% 100%", animation:"shimmer 4s ease-in-out infinite", opacity:0.16,
              }}/>
              <span style={{position:"relative", zIndex:1}}>
                {loading ? "Entrando..." : "Entrar"}
              </span>
            </button>
          </form>
          </div>

          <p style={{
            position:"absolute", bottom:28, left:80,
            fontFamily:"Poppins", fontSize:9, fontWeight:300,
            color:"rgba(245,244,240,0.10)", letterSpacing:"0.12em", textTransform:"uppercase",
          }}>
            Saint Germain · Grupo Next · 2026
          </p>
        </div>
      )}
    </div>
  );
}
