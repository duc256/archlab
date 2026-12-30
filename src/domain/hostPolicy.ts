import { BALANCER_CPU_MILLICORES, BALANCER_MEMORY_MIB, type Experiment } from './types.ts';

/** InfraForge's provisional host caps. Advisory here: they never restrict simulation. */
export function hostPolicyWarnings(experiment: Experiment): string[] {
  const { application, database } = experiment.architecture;
  const users = experiment.workload.virtual_users;
  const cpu =
    application.replicas * application.cpu_millicores + database.cpu_millicores + BALANCER_CPU_MILLICORES;
  const memory =
    application.replicas * application.memory_mib + database.memory_mib + BALANCER_MEMORY_MIB;
  const warnings: string[] = [];
  if (users > 500) {
    warnings.push(`${users} users exceeds InfraForge's initial limit of 500 real users.`);
  }
  if (cpu > 6000) {
    warnings.push(`Configured service CPU ${cpu}m exceeds InfraForge's initial 6000m budget.`);
  }
  if (memory > 8192) {
    warnings.push(`Configured service memory ${memory} MiB exceeds InfraForge's initial 8192 MiB budget.`);
  }
  return warnings;
}
