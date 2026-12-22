import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import bcrypt from "bcryptjs";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "./db";
import { storage } from "./storage";
import type { Express, Request, Response, NextFunction } from "express";
import { CONTACT_EMAIL } from "../shared/branding";

/**
 * Why a correct password does not let the person in. Only shown after the
 * password check, so it reveals nothing to someone who does not know it.
 */
export function inactiveAccountMessage(user: { status: string; role: string }): string {
  if (user.status === "PENDING_VALIDATION") {
    const who = user.role === "JUNIOR" ? "votre professeur" : "votre personne de confiance (aidant)";
    return `Votre compte est en attente de validation par ${who}.`;
  }
  return `Votre compte est suspendu. Pour en savoir plus, écrivez à l'équipe : ${CONTACT_EMAIL}.`;
}

const PgSession = connectPgSimple(session);

declare global {
  namespace Express {
    interface User {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      role: string;
      status: string;
      birthDate: Date | null;
      birthPlace: string | null;
      phone: string | null;
      address: string | null;
      city: string | null;
      postalCode: string | null;
      bio: string | null;
      desiredActivity: string | null;
      schoolName: string | null;
      referentTitle: string | null;
      referentFirstName: string | null;
      referentLastName: string | null;
      referentEmail: string | null;
      trustedPersonName: string | null;
      trustedPersonEmail: string | null;
      linkedSeniorId: string | null;
      emailVerifiedAt: Date | null;
      profilePhoto: string | null;
    }
  }
}

export function mapUserToSession(user: any): Express.User {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    status: user.status,
    birthDate: user.birthDate,
    birthPlace: user.birthPlace ?? null,
    phone: user.phone,
    address: user.address,
    city: user.city,
    postalCode: user.postalCode,
    bio: user.bio,
    desiredActivity: user.desiredActivity,
    schoolName: user.schoolName,
    referentTitle: user.referentTitle,
    referentFirstName: user.referentFirstName,
    referentLastName: user.referentLastName,
    referentEmail: user.referentEmail,
    trustedPersonName: user.trustedPersonName,
    trustedPersonEmail: user.trustedPersonEmail,
    linkedSeniorId: user.linkedSeniorId ?? null,
    emailVerifiedAt: user.emailVerifiedAt ?? null,
    profilePhoto: user.profilePhoto,
  };
}

export function setupAuth(app: Express) {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    throw new Error("SESSION_SECRET environment variable is required");
  }

  app.use(
    session({
      store: new PgSession({
        pool: pool as any,
        tableName: "session",
        createTableIfMissing: true,
        // Purge des sessions expirées une fois par jour (défaut : 15 min).
        // Chaque purge réveille Neon ; toutes les 15 min, la base ne dormait
        // presque jamais. Une session expirée est de toute façon refusée à la
        // lecture, la purge ne fait que libérer de la place.
        pruneSessionInterval: 24 * 60 * 60,
      }),
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        maxAge: 7 * 24 * 60 * 60 * 1000,
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
      },
    })
  );

  app.use(passport.initialize());
  app.use(passport.session());

  passport.use(
    new LocalStrategy(
      { usernameField: "email", passwordField: "password" },
      async (email, password, done) => {
        try {
          const user = await storage.getUserByEmail(email.toLowerCase().trim());

          if (!user) {
            return done(null, false, { message: "Email ou mot de passe incorrect" });
          }

          const isValid = await bcrypt.compare(password, user.password);
          if (!isValid) {
            return done(null, false, { message: "Email ou mot de passe incorrect" });
          }

          if (user.status !== "ACTIVE") {
            return done(null, false, { message: inactiveAccountMessage(user) });
          }

          // Inactivity tracking (RGPD): a failure here must never lock the
          // user out, so it is logged and the login goes on.
          await storage.recordLogin(user.id).catch((err) =>
            console.error("[AUTH] Échec d'enregistrement de la connexion:", err)
          );

          return done(null, mapUserToSession(user));
        } catch (err) {
          return done(err);
        }
      }
    )
  );

  passport.serializeUser((user, done) => {
    done(null, user.id);
  });

  passport.deserializeUser(async (id: string, done) => {
    try {
      const user = await storage.getUser(id);
      // Checked on every request, not only at login: a suspended or banned
      // account must lose access at once, not when its cookie expires (7 days).
      if (!user || user.status !== "ACTIVE") {
        return done(null, false);
      }
      done(null, mapUserToSession(user));
    } catch (err) {
      done(err);
    }
  });
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "Non authentifié" });
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "Non authentifié" });
  }
  if (req.user?.role !== "ADMIN") {
    return res.status(403).json({ message: "Accès réservé aux administrateurs" });
  }
  next();
}
