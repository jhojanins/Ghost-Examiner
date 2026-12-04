import { defineCatalog } from '@ghost-examiner/core';

/** App strings (design §6), written with the ghost-persona skill. Spanish uses "tú". */
export const messages = defineCatalog(
  {
    title: 'Ghost Interview',
    'intro.heading': 'A short practice interview',
    'intro.text':
      'The examiner asks one question. Answer by voice or typing, check how it was understood, and get practice feedback. There is no time limit.',
    'intro.start': 'Start',
    'intro.kit': 'One of two practices built on the Ghost Examiner kit: same ghost, a different job.',
    'intro.kit.link': 'See both practices',
    'summary.heading': 'End of the practice',
    'summary.again': 'Practice again',
  },
  {
    title: 'Entrevista fantasma',
    'intro.heading': 'Una entrevista corta de práctica',
    'intro.text':
      'El examinador te hace una pregunta. Respondes por voz o escribiendo, revisas cómo se entendió y recibes comentarios de práctica. No hay límite de tiempo.',
    'intro.start': 'Empezar',
    'intro.kit': 'Una de las dos prácticas hechas con el kit Ghost Examiner: el mismo fantasma, otro trabajo.',
    'intro.kit.link': 'Ver las dos prácticas',
    'summary.heading': 'Fin de la práctica',
    'summary.again': 'Practicar otra vez',
  },
);
