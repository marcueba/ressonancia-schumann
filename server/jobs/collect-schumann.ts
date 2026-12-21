import { config } from 'dotenv';
config();
import { latestMeasurementAgeHours, runCollector } from '../services/collector';
import { exitCodeFor, MAX_HOURS_WITHOUT_NEW_READING } from './collect-exit';


async function main() {
  console.log('[Schumann Job] started');

  // Configura o DATA_MODE explicitamente se não estiver
  if (process.env.DATA_MODE !== 'live') {
    process.env.DATA_MODE = 'live';
  }

  try {
    const result = await runCollector();
    const age = result === 'already_exists' ? await latestMeasurementAgeHours() : null;
    const code = exitCodeFor(result, age);
    if (code === 0) {
      console.log(`[Schumann Job] completed (${result})`);
    } else if (result === 'already_exists') {
      console.error(`[Schumann Job] failed: nenhuma leitura nova há mais de ${MAX_HOURS_WITHOUT_NEW_READING} h`);
    } else if (result === 'no_valid_observation') {
      console.error('[Schumann Job] failed: a fonte não trouxe observação válida; nada foi gravado');
    } else {
      console.error('[Schumann Job] failed to collect; nada foi gravado');
    }
    process.exit(code);
  } catch (error: any) {
    // Mensagem sanitizada
    console.error(`[Schumann Job] Error: ${error.message || 'Unknown error'}`);
    process.exit(1);
  }
}

main();
