// Fonction Vercel : /api/membership/* (adhésions LabMath, stockage Supabase)
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, ADMIN_KEY, TOKEN_SECRET } = process.env;
const TABLE = 'adhesions';
const STATUTS = ['en_attente', 'accepte', 'refuse'];
const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY) : null;

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const sign = (p) => crypto.createHmac('sha256', TOKEN_SECRET || ADMIN_KEY || '').update(p).digest('base64url');
const makeToken = () => {
  const p = Buffer.from(JSON.stringify({ exp: Date.now() + 8 * 3600e3 })).toString('base64url');
  return `${p}.${sign(p)}`;
};
const validToken = (req) => {
  const [p, sig] = String(req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!p || !sig || !same(sig, sign(p))) return false;
  try { return JSON.parse(Buffer.from(p, 'base64url')).exp > Date.now(); } catch { return false; }
};

module.exports = async (req, res) => {
  const out = (code, body) => res.status(code).json(body);
  if (!supabase || !ADMIN_KEY) return out(500, { success: false, error: 'Configuration serveur incomplète' });
  const { route, id } = req.query; // fournis par les réécritures de vercel.json
  const body = req.body && typeof req.body === 'object' ? req.body : {};

  try {
    if (req.method === 'POST' && route === 'submit') {
      const required = ['prenom', 'nom', 'email', 'telephone', 'titre', 'domaine', 'motivation'];
      for (const f of required) if (!String(body[f] || '').trim()) return out(400, { success: false, error: `Le champ ${f} est requis` });
      const email = body.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return out(400, { success: false, error: "Format d'email invalide" });
      const dup = await supabase.from(TABLE).select('email').eq('email', email).maybeSingle();
      if (dup.error) return out(500, { success: false, error: 'Erreur lors de la vérification' });
      if (dup.data) return out(400, { success: false, error: 'Cet email est déjà utilisé pour une adhésion' });
      const cut = (v, n = 3000) => (v ? String(v).slice(0, n) : null);
      const row = {
        prenom: cut(body.prenom.trim(), 100), nom: cut(body.nom.trim().toUpperCase(), 100),
        date_naissance: body.dateNaissance || null, nationalite: cut(body.nationalite, 100), email,
        telephone: cut(body.telephone.trim(), 40), adresse: cut(body.adresse, 300), ville: cut(body.ville, 100),
        pays: cut(body.pays, 100), titre: cut(body.titre.trim(), 150), institution: cut(body.institution, 200),
        domaine: cut(body.domaine, 150), presentation: cut(body.presentation), motivation: cut(body.motivation.trim()),
        interets: cut(body.interets), liens: cut(body.liens), newsletter: !!body.newsletter, statut: 'en_attente',
      };
      const ins = await supabase.from(TABLE).insert([row]).select().single();
      if (ins.error) return out(500, { success: false, error: "Erreur lors de l'enregistrement" });
      return out(200, { success: true, message: "Votre demande d'adhésion a été enregistrée avec succès", id: ins.data.id });
    }

    if (req.method === 'POST' && route === 'login') {
      if (!same(body.password || '', ADMIN_KEY)) return out(401, { success: false, error: "Clé d'accès incorrecte" });
      return out(200, { success: true, message: 'Connexion réussie', token: makeToken() });
    }

    if (!validToken(req)) return out(401, { success: false, error: 'Non autorisé' });

    if (req.method === 'GET' && route === 'members') {
      const r = await supabase.from(TABLE).select('*').order('date_soumission', { ascending: false });
      if (r.error) return out(500, { success: false, error: 'Erreur lors de la récupération des membres' });
      return out(200, { success: true, total: r.data.length, data: r.data });
    }
    if (req.method === 'GET' && route === 'member' && id) {
      const r = await supabase.from(TABLE).select('*').eq('id', id).maybeSingle();
      return r.data ? out(200, { success: true, data: r.data }) : out(404, { success: false, error: 'Membre non trouvé' });
    }
    if (req.method === 'PUT' && route === 'update' && id) {
      if (!STATUTS.includes(body.statut)) return out(400, { success: false, error: 'Statut invalide' });
      const r = await supabase.from(TABLE).update({ statut: body.statut, date_maj: new Date().toISOString() }).eq('id', id).select().maybeSingle();
      if (r.error) return out(500, { success: false, error: 'Erreur lors de la mise à jour' });
      return r.data ? out(200, { success: true, message: `Statut mis à jour: ${body.statut}`, data: r.data }) : out(404, { success: false, error: 'Membre non trouvé' });
    }
    return out(404, { success: false, error: 'Route inconnue' });
  } catch (e) {
    return out(500, { success: false, error: 'Erreur serveur' });
  }
};
