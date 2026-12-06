import { Injectable } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import { filter, map } from 'rxjs/operators';

export interface RealtimeEvent {
  organisationId: string;
  type:
    | 'telemetry.ingested'
    | 'alert.fired'
    | 'alert.updated'
    | 'incident.created'
    | 'incident.updated'
    | 'ai.completed'
    | 'remediation.updated'
    | 'chaos.changed';
  payload: Record<string, unknown>;
  timestamp: string;
}

@Injectable()
export class RealtimeService {
  private readonly stream$ = new Subject<RealtimeEvent>();

  public publish(
    organisationId: string,
    type: RealtimeEvent['type'],
    payload: Record<string, unknown>,
  ): void {
    this.stream$.next({
      organisationId,
      type,
      payload,
      timestamp: new Date().toISOString(),
    });
  }

  public subscribeForOrg(organisationId: string): Observable<MessageEvent> {
    return this.stream$.pipe(
      filter((ev) => ev.organisationId === organisationId),
      map(
        (ev) =>
          ({
            data: ev,
          }) as MessageEvent,
      ),
    );
  }
}
