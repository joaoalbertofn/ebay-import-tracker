import type { Metadata } from 'next';
import { ImportSimulatorView } from '@/components/simulator/ImportSimulatorView';

export const metadata: Metadata = {
  title: 'Simulador de Importação | CD Import Tracker',
  description:
    'Simule o custo final de importação de CDs e Vinis do eBay usando as faixas de peso dos redirecionadores e as médias reais do seu histórico.',
};

export default function SimuladorPage() {
  return <ImportSimulatorView />;
}
