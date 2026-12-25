"""Independent check of the JavaScript engine.

The same posterior is written again in JAX from the model description, in the original coordinates (theta, tau, nu), with the
trees summed in log space, and sampled with NumPyro's NUTS. Two things must agree with js/model.js and js/nuts.js:
  1. log densities at random points, up to one constant;
  2. posterior means and standard deviations of all continuous unknowns.

    node tools/export_model.js > /tmp/model.json && python python/verify.py /tmp/model.json
Needs: pip install "jax[cpu]" numpyro
"""
import json, sys
import numpy as np
import jax, jax.numpy as jnp
from jax.scipy.special import logsumexp
jax.config.update("jax_enable_x64", True)
import numpyro
numpyro.set_host_device_count(1)
from numpyro.infer import MCMC, NUTS

d = json.load(open(sys.argv[1]))
A = lambda k: jnp.asarray(d[k], dtype=jnp.float64)
B, I = d["bars"], d["idx"]
mu, sd, chroma, T, V, dn, sy, E = map(A, ("mu", "sd", "chroma", "T", "V", "dn", "sy", "E"))
K, KR, P = len(T), len(dn), len(mu)
G0, sims = A("G0").reshape(K, K), A("sims").reshape(KR, KR)
t = np.arange(B)
C = d["amp"] ** 2 * (np.exp(-0.5 * ((t[:, None] - t[None]) / d["ell"]) ** 2) + 0.02 * np.eye(B))
Ci = jnp.asarray(np.linalg.inv(C))
sH, sV, sR = 0.55 * d["obey"], 0.6 * d["obey"], 0.75 * d["obey"]
obs = lambda c: (jnp.asarray([x is not None for x in d[c]]), jnp.asarray([x if x is not None else 0.0 for x in d[c]]))
(oT, yT), (oV, yV) = obs("curveT"), obs("curveV")

def tree(nodes, evid, mats, roots):
    msg = {}
    out = 0.0
    for i in reversed(range(len(nodes))):
        b = evid[i] + sum((msg[j] for j, n in enumerate(nodes) if n["p"] == i), jnp.zeros_like(evid[i]))
        if nodes[i]["p"] >= 0: msg[i] = logsumexp(mats(i) + b[None, :], axis=1)
        else: out = out + logsumexp(roots(i) + b)
    return out

def logdensity(x):
    th, tau, nu = x[:P], x[P:P + B], x[P + B:]
    lp = -0.5 * jnp.sum(((th - mu) / sd) ** 2)
    for v, m in ((tau, A("mT")), (nu, A("mV"))): lp += -0.5 * (v - m) @ Ci @ (v - m)
    lp += -0.5 * jnp.sum(oT * ((yT - tau) / d["sigmaY"]) ** 2) - 0.5 * jnp.sum(oV * ((yV - nu) / d["sigmaY"]) ** 2)
    LG = jax.nn.log_softmax(G0 + th[I["color"]] * chroma[None, :], axis=1)
    LA, LB = jax.nn.log_softmax(A("stA")), jax.nn.log_softmax(A("stB"))
    evH = []
    for n in d["H"]:
        e = jnp.zeros(K) if n["ev"] is None else jnp.asarray(n["ev"])
        for b, w in n["where"]: e = e - w * 0.5 * (((tau[b] - T) / sH) ** 2 + ((nu[b] - V) / sV) ** 2)
        evH.append(e)
    lp += tree(d["H"], evH, lambda i: LG, lambda i: LA if d["H"][i]["start"] == "A" else LB)
    U, rho = A("U0") + th[I["dens"]] * dn + th[I["sync"]] * sy, jnp.exp(th[I["copy"]])
    LR = {k: jax.nn.log_softmax(U[None, :] + m * rho * sims, axis=1) for k, m in d["edge"].items()}
    evR = []
    for n in d["R"]:
        e = jnp.zeros(KR) if n["ev"] is None else jnp.asarray(n["ev"])
        for b in n["where"]: e = e - 0.5 * ((tau[b] - (E - d["aR"])) / sR) ** 2
        evR.append(e)
    return lp + tree(d["R"], evR, lambda i: LR[d["R"][i]["edge"]], lambda i: jax.nn.log_softmax(U))

f = jax.jit(logdensity)
diff = np.array([float(f(jnp.asarray(p["th"] + p["tau"] + p["nu"]))) - p["lp"] for p in d["pts"]])
spread = np.ptp(diff)
print(f"log density: JAX minus JS is constant to {spread:.1e} over {len(diff)} random points")
assert spread < 1e-6

S = jnp.concatenate([sd, jnp.full(2 * B, 0.4)])
M0 = jnp.concatenate([mu, A("mT"), A("mV")])
mc = MCMC(NUTS(potential_fn=lambda z: -logdensity(M0 + S * z), dense_mass=True, target_accept_prob=0.85), num_warmup=600, num_samples=1500, num_chains=4, chain_method="sequential", progress_bar=False)
mc.run(jax.random.PRNGKey(0), init_params=jax.random.normal(jax.random.PRNGKey(1), (4, P + 2 * B)) * 0.3)
z = np.asarray(M0 + S * mc.get_samples(group_by_chain=True))
js = np.asarray(d["draws"])
from numpyro.diagnostics import effective_sample_size, split_gelman_rubin
names = d["names"] + [f"tension {b + 1}" for b in range(B)] + [f"brightness {b + 1}" for b in range(B)]
se = lambda x: x.reshape(-1, x.shape[-1]).std(0) / np.sqrt(np.minimum(effective_sample_size(x), x.shape[0] * x.shape[1]))
zs = (js.mean((0, 1)) - z.mean((0, 1))) / np.sqrt(se(js) ** 2 + se(z) ** 2)
ratio = js.reshape(-1, js.shape[-1]).std(0) / z.reshape(-1, z.shape[-1]).std(0)
print(f"NumPyro max R-hat {split_gelman_rubin(z).max():.3f}; JS max R-hat {split_gelman_rubin(js).max():.3f}")
print(f"posterior means: largest z-score {np.abs(zs).max():.2f} over {len(zs)} unknowns (|z| > 2: {(np.abs(zs) > 2).sum()})")
print(f"posterior sds: JS / NumPyro between {ratio.min():.3f} and {ratio.max():.3f}")
for i in list(range(3)) + [I["copy"], P + 10]: print(f"  {names[i]:12s} JS {js[..., i].mean():7.3f} ± {js[..., i].std():.3f}   NumPyro {z[..., i].mean():7.3f} ± {z[..., i].std():.3f}")
assert np.abs(zs).max() < 4 and ratio.min() > 0.93 and ratio.max() < 1.07
print("agree")
