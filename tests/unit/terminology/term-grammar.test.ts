/** Company terms inside existing labels: French agreement, English article, no doubled words, placeholders untouched. */
import { describe, expect, it } from "vitest";

import { createMessageAdapter } from "@/lib/terminology-client";
import { frenchGender, replaceTerms, type TermForm } from "@/lib/term-grammar";

const forms = (one: string, other: string, word = "projet", words = "projets"): TermForm[] => [
  { word, override: one, plural: false },
  { word: words, override: other, plural: true },
];
const mission = forms("Mission", "Missions");
const intervention = forms("Intervention", "Interventions", "tâche", "tâches");
const order = forms("Ordre de travail", "Ordres de travail", "tâche", "tâches");
const vehicle = forms("Dossier véhicule", "Dossiers véhicules");

describe("frenchGender", () => {
  it("knows the template words", () => {
    for (const word of ["Chantier", "Site", "Jardin", "Dossier véhicule", "Ordre de travail", "Passage", "Livrable", "Maître d'ouvrage", "Projet informatique"]) expect(frenchGender(word), word).toBe("m");
    for (const word of ["Mission", "Missions", "Intervention", "Commande client", "Prestation", "Visite"]) expect(frenchGender(word), word).toBe("f");
  });
});

describe("replaceTerms (fr)", () => {
  it.each([
    ["Nouveau projet", "Nouvelle mission"],
    ["Modifier le projet", "Modifier la mission"],
    ["Aucun projet", "Aucune mission"],
    ["Tous les projets", "Toutes les missions"],
    ["Supprimer ce projet ?", "Supprimer cette mission ?"],
    ["Saisissez le nom du projet.", "Saisissez le nom de la mission."],
    ["{label} lié au projet.", "{label} lié à la mission."],
    ["Projet {number} créé.", "Mission {number} créée."],
    ["Projet enregistré.", "Mission enregistrée."],
    ["Le projet a été modifié par quelqu’un d’autre.", "La mission a été modifiée par quelqu’un d’autre."],
    ["Les projets n'ont pas pu être chargés.", "Les missions n'ont pas pu être chargées."],
    ["Cet élément est déjà lié à un autre projet.", "Cet élément est déjà lié à une autre mission."],
    ["Chef de projet", "Chef de mission"],
  ])("%s", (label, expected) => expect(replaceTerms(label, mission, "fr")).toBe(expected));

  it.each([
    ["Nouvelle tâche", "Nouvel ordre de travail"],
    ["Titre de la nouvelle tâche", "Titre du nouvel ordre de travail"],
    ["Supprimer la tâche", "Supprimer l'ordre de travail"],
    ["Supprimer cette tâche ?", "Supprimer cet ordre de travail ?"],
    ["Aucune tâche ici.", "Aucun ordre de travail ici."],
    ["Toutes les tâches", "Tous les ordres de travail"],
    ["Tâche créée.", "Ordre de travail créé."],
    ["Tâche qui vous est assignée : {title}", "Ordre de travail qui vous est assigné : {title}"],
    ["La tâche est déjà assignée à cette personne.", "L'ordre de travail est déjà assigné à cette personne."],
    ["Échéance de tâche : {title}", "Échéance d'ordre de travail : {title}"],
    ["Mes tâches", "Mes ordres de travail"],
    ["Tâches ouvertes", "Ordres de travail ouverts"],
    ["{count} tâche(s) en retard", "{count} ordres de travail en retard"],
    ["{count} tâche(s) ouverte(s) qui vous sont assignées", "{count} ordres de travail ouverts qui vous sont assignées"],
  ])("%s", (label, expected) => expect(replaceTerms(label, order, "fr")).toBe(expected));

  it("elides before a vowel and keeps the feminine", () => {
    expect(replaceTerms("Supprimer la tâche", intervention, "fr")).toBe("Supprimer l'intervention");
    expect(replaceTerms("Titre de la tâche", intervention, "fr")).toBe("Titre de l'intervention");
    expect(replaceTerms("Tâche créée.", intervention, "fr")).toBe("Intervention créée.");
    expect(replaceTerms("Nouveau projet", vehicle, "fr")).toBe("Nouveau dossier véhicule");
  });

  it("does not double a term that contains the default word, and leaves placeholders alone", () => {
    const it = forms("Projet informatique", "Projets informatiques");
    const once = replaceTerms("Nouveau projet", it, "fr");
    expect(once).toBe("Nouveau projet informatique");
    expect(replaceTerms(once, it, "fr")).toBe(once);
    expect(replaceTerms("{projet} du projet", mission, "fr")).toBe("{projet} de la mission");
  });
});

describe("replaceTerms (en)", () => {
  it("fits the article and keeps the case", () => {
    const engagement = forms("Engagement", "Engagements", "project", "projects");
    expect(replaceTerms("Added to a project", engagement, "en")).toBe("Added to an engagement");
    expect(replaceTerms("New project", engagement, "en")).toBe("New engagement");
    expect(replaceTerms("All projects", engagement, "en")).toBe("All engagements");
    expect(replaceTerms("No project yet", forms("IT project", "IT projects", "project", "projects"), "en")).toBe("No IT project yet");
  });
});

describe("createMessageAdapter", () => {
  it("is absent without a renamed project / task / client and skips the platform's own messages", () => {
    expect(createMessageAdapter({})).toBeNull();
    expect(createMessageAdapter({ client: { en: "Client", fr: "Client" }, site: { en: "Plot", fr: "Parcelle" } })).toBeNull();
    const adapt = createMessageAdapter({ project: { en: "Engagement", fr: "Mission" } })!;
    expect(adapt("fr", "projects.ui.newProject", "Nouveau projet")).toBe("Nouvelle mission");
    expect(adapt("fr", "terms.project.one", "Projet")).toBe("Projet");
  });

  it("says the trade's word for client everywhere (report C1)", () => {
    const adapt = createMessageAdapter({ client: { en: "Client", fr: "Maître d'ouvrage" }, clients: { en: "Clients", fr: "Maîtres d'ouvrage" } })!;
    const fr = (text: string) => adapt("fr", "activity.headlines.x", text);
    expect(fr("Client ajouté")).toBe("Maître d'ouvrage ajouté");
    expect(fr("Aucun client. Ajoutez votre premier client pour commencer.")).toBe("Aucun maître d'ouvrage. Ajoutez votre premier maître d'ouvrage pour commencer.");
    expect(fr("Envoyer au client")).toBe("Envoyer au maître d'ouvrage");
    expect(fr("Gérez les clients et conservez un historique contextuel.")).toBe("Gérez les maîtres d'ouvrage et conservez un historique contextuel.");
    expect(fr("L'e-mail du client est requis")).toBe("L'e-mail du maître d'ouvrage est requis");
    expect(fr("Tous les clients")).toBe("Tous les maîtres d'ouvrage");
    expect(adapt("en", "x", "Add a client")).toBe("Add a client");
    expect(fr(fr("Nouveau client"))).toBe("Nouveau maître d'ouvrage");
  });
});
