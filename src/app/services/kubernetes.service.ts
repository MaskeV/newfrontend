import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { map } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class KubernetesService {

  private readonly BASE_URL = environment.baseUrl+'/k8s/api/cluster';
  private readonly POD_METRICS_URL = 'http://localhost:12050/api/k8s/pod-metrics';
  private readonly LOGS_URL = environment.baseUrl+'/api/k8s/logs';
  private readonly VOLUMES_URL = `http://localhost:12050/api/k8s/volumes`;
  private readonly NODE_METRICS_URL = 'http://localhost:12050/api/k8s/node';
  private readonly SERVICE_METRICS_URL = 'http://localhost:12050/api/k8s/service';
  private readonly APISERVER_URL = 'http://localhost:12050/api/k8s/apiserver';
  private readonly STATEFULSET_URL = environment.baseUrl+'/api/k8s/statefulset';
  private readonly DEPLOYMENT_METRICS_URL ='http://localhost:12050/api/k8s/deployment';
  private readonly DAEMONSET_METRICS_URL = 'http://localhost:12050/api/k8s/daemonset';
  private readonly PVPVC_METRICS_URL ='http://localhost:12050/api/k8s/pvpvc' ;
  private readonly CLUSTER_URL = 'http://localhost:12050/api/k8s/cluster';
  private readonly PROXY_URL = environment.baseUrl+'/api/k8s/proxy';
  private readonly CLUSTER_METADATA_URL = environment.baseUrl+'/api/k8s/metadata';


    //private readonly BASE_URL = 'http://localhost:12048/k8s/api/cluster';
    // private readonly POD_METRICS_URL = 'http://localhost:12048/api/k8s/pod-metrics';
    // private readonly LOGS_URL = 'http://localhost:12048/api/k8s/logs';
    // private readonly VOLUMES_URL = 'http://localhost:12048/api/k8s/volumes';
    // private readonly NODE_METRICS_URL = 'http://localhost:12048/api/k8s/node';
    // private readonly SERVICE_METRICS_URL = 'http://localhost:12048/api/k8s/service';
    // private readonly APISERVER_URL = 'http://localhost:12048/api/k8s/apiserver';
    // private readonly STATEFULSET_URL = 'http://localhost:12048/api/k8s/statefulset';
    // private readonly DEPLOYMENT_METRICS_URL = 'http://localhost:12048/api/k8s/deployment';
    // private readonly DAEMONSET_METRICS_URL = 'http://localhost:12048/api/k8s/daemonset';
    // private readonly PVPVC_METRICS_URL = 'http://localhost:12048/api/k8s/pvpvc';
    // private readonly CLUSTER_URL = 'http://localhost:12048/api/k8s/cluster/overview';
    // private readonly PROXY_URL = 'http://localhost:12048/api/k8s/proxy';
    // private readonly CLUSTER_METADATA_URL = 'http://localhost:12048/api/k8s/metadata';


  //  api server

  private entityId: string = 'azhzLWNsdXN0ZXI6Om1pbmlrdWJl.1';
  private st: string = '202512291100';
  private et: string = '202512291130';

  constructor(private http: HttpClient) { }

  /* ================= COMMON PARAMS ================= */
  private getParams(): HttpParams {
    return new HttpParams()
      .set('entityId', this.entityId)
      .set('st', this.st)
      .set('et', this.et);
  }

  getCombinedMetrics(): Observable<any> {

    const body = {
      entityIds: [this.entityId],
      st: this.st,
      et: this.et
    };

    return this.http.post(
      `${this.BASE_URL}/getCombinedMetrics`,
      body
    );
  }


  getLatestClusterStats(): Observable<any> {
    return this.http.get(`${this.BASE_URL}/latestClusterStats`, { params: this.getParams() });
  }

  getClusterCPUResourceTrend(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterCPUResourceTrend`, { params });
  }

  getClusterMemoryResourceTrend(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterMemoryResourceTrend`, { params });
  }

  getClusterStorageResourceTrend(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterStorageResourceTrend`, { params });
  }

  getClusterNodeStatus(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterNodeStatus`, { params });
  }

  getClusterDeploymentStatus(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterDeploymentStatus`, { params });
  }

  getUniqueNamespaces(hostName: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.CLUSTER_URL}/namespaces/unique`, { params }).pipe(this.unwrap());
  }

  getClusterDeploymentSpecReplicas(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterDeploymentSpecReplicas`, { params });
  }

  getClusterServiceStatus(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterServiceStatus`, { params });
  }

  getClusterPodStatusNotRunning(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterPodStatusNotRunning`, { params });
  }

  getClusterPodStatusWaiting(entityId: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('entityId', entityId)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.BASE_URL}/clusterPodStatusWaiting`, { params });
  }

  // node 
  getClusterNodePodTotalTrend(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/clusterNodePodTotalTrend`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
    );
  }

  /* ================= NODE : CPU RESOURCES ================= */

  getNodeCPUResourceTrend(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/nodeCPUResourceTrend`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
    );
  }

  /* ================= NODE : MEMORY RESOURCES ================= */

  getNodeMemoryResourceTrend(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/nodeMemoryResourceTrend`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
     );
  }

  /* ================= NODE : STORAGE RESOURCES ================= */

  getNodeStorageResourceTrend(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/nodeStorageResourceTrend`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
    );
  }

  /* ================= NODE : CPU USAGE ================= */

  getNodeCPUUsageTrend(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/nodeCPUUsageTrend`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
    );
  }

  /* ================= NODE : MEMORY USAGE ================= */

  getNodeMemoryUsageTrend(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/nodeMemoryUsageTrend`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
    );
  }

  /* ================= NODE : NETWORK ================= */

  getNodeNetworkUsageTrend(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/nodeNetworkUsageTrend`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
    );
  }

  /* ================= NODE : STATUS ================= */

  getNodeStatus(
    entityId: string,
    st: string,
    et: string
  ): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/clusterNodeStatusofParticularNode`,
      {
        params: new HttpParams()
          .set('entityId', entityId)
          .set('st', st)
          .set('et', et)
      }
    );
  }
  getNodeCombinedMetrics(st: string, et: string): Observable<any> {
    return this.http.get(
      `${this.BASE_URL}/nodeCombinedMetrics`,
      {
        params: new HttpParams()
          .set('st', st)
          .set('et', et)
      }
    );
  }

  // service





  // Pod Metrics

  private unwrap<T = any>() {
    return map((res: any): T => {
      if (res?.serviceStatus !== 'Success') {
        throw new Error(res?.serviceError || 'Request failed');
      }
      return res.serviceResponse as T;
    });
  }


 private postPod(
  path: string,
  st: string,
  et: string,
  hostName: string,
  namespaces: string[] = [],
  podNames: string[] = [],
  resolution?: string
): Observable<any> {
  const payload = {
    st,
    et,
    hostName,
    namespaces,
    podNames,
    ...(resolution ? { resolution } : {})
  };

  return this.http
    .post<any>(`${this.POD_METRICS_URL}/${path}`, payload)
    .pipe(this.unwrap());
}


getPodNames(hostName: string, st: string, et: string, namespaces?: string[]): Observable<any> {
   const body = { st, et, hostName, namespaces };

    return this.http.post(
      `${this.POD_METRICS_URL}/unique`,
      body
    );
  }


  getPodCpuMetrics(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[], resolution?: string){

    return this.postPod('cpu',st,et,hostName,namespaces,podNames,resolution);
  }

  getPodMemoryMetrics(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[], resolution?: string) {
     return this.postPod('memory',st,et,hostName,namespaces,podNames,resolution);
  }

  getPodCpuLimitMetrics(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[], resolution?: string) {
   return this.postPod('cpu-limit',st,et,hostName,namespaces,podNames,resolution);
  
  }

  getPodMemoryLimitMetrics(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[],  resolution?: string){
   return this.postPod('memory-limit',st,et,hostName,namespaces,podNames,resolution);
  
  }

  getPodMemoryWorkingSetLimitMetrics(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[], resolution?: string) {
    return this.postPod('memory-working-set-limit',st,et,hostName,namespaces,podNames,resolution);
  }

  getPodNetworkTxMetrics(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[], resolution?: string) {
   return this.postPod('network-tx',st,et,hostName,namespaces,podNames,resolution);
  }

  getPodNetworkRxMetrics(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[], resolution?: string){
   return this.postPod('network-rx',st,et,hostName,namespaces,podNames,resolution);
  
  }
    
  getPodStatus(st: string, et: string, hostName: string, namespaces?: string[], podNames?: string[]){
  return this.postPod('status',st,et,hostName,namespaces,podNames);
  }

  //Log 

  getLogsLevelsOverTime(hostName: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.LOGS_URL}/levels-over-time`, { params });
  }

  getLogsList(
    hostName: string,
    st: string,
    et: string,
    size: number,
    page: number,
    filters: { key: string; value: string }[]
  ): Observable<any> {
    let params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et)
      .set('size', size)
      .set('page', page);

    filters.forEach((filter) => {
      if (filter.key && filter.value) {
        params = params.set(filter.key, filter.value);
      }
    });

    return this.http.get(`${this.LOGS_URL}/list`, { params });
  }

//volumes
  getVolumeUsagePerPod(
    hostName: string,
    st: string,
    et: string,
    namespaces?: string[],
    podNames?: string[],
    volumeNames?: string[]
  ): Observable<any> {
     const body = { st, et, hostName, namespaces, podNames, volumeNames };

    return this.http.post(`${this.VOLUMES_URL}/usage`, body).pipe(this.unwrap());
  }

  getVolumeFileInodes(
    hostName: string,
    st: string,
    et: string,
    namespaces?: string[],
    podNames?: string[],
    volumeNames?: string[]
  ): Observable<any> {
   const body = { st, et, hostName, namespaces, podNames, volumeNames };

    return this.http.post(`${this.VOLUMES_URL}/file-inodes`, body).pipe(this.unwrap());
  }

  getVolumeFsInfo(
    hostName: string,
    st: string,
    et: string,
    namespaces?: string[],
    podNames?: string[],
    volumeNames?: string[]
  ): Observable<any> {
    
    const body = { st, et, hostName, namespaces, podNames, volumeNames };

    return this.http.post(`${this.VOLUMES_URL}/fs-info`, body).pipe(this.unwrap());
  }

  // Proxy Dashboard
  

  getProxyNetworkLatency(hostName:string, st: string, et: string): Observable<any>{
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/network-latency`, { params });
  }

  getProxySyncRulesLatency(hostName:string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/sync-rules-latency`, { params });
  }

  getProxyAvgResidentMemory(hostName:string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/avg-resident-memory`, { params });
  }

  getProxyCpuUsage(hostName:string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/cpu-usage`, { params });
  }

  getProxyRequestLatency(hostName:string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/request-latency`, { params });
  }

  getProxyRequestsRate(hostName:string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/requests-rate`, { params });
  }

  getProxyClientErrorRate(hostName:string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/client-error-rate`, { params });
  }

  getProxyProcessMetrics(hostName:string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', hostName)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.PROXY_URL}/process-metrics`, { params });
  }

  

  getClusterNodesStatus(host: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.CLUSTER_URL}/nodes/status`, { params }).pipe(this.unwrap());
  }

  getClusterNodeOverview(host: string, st: string, et: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    return this.http.get(`${this.CLUSTER_URL}/node-overview`, { params }).pipe(this.unwrap());
  }

  getClusterRunningPods(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/pods/namespace`, { params }).pipe(this.unwrap());
  }

  getClusterMetadataStructure(): Observable<any> {
    return this.http.get(`${this.CLUSTER_METADATA_URL}/structure`);
  }

  getNodesByAppId(payload: string[]): Observable<any> {
    return this.http.post(`${this.CLUSTER_METADATA_URL}/nodes-by-appid`, payload);
  }

  getClusterPodsStatus(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/pods/status`, { params }).pipe(this.unwrap());
  }

  getClusterDeploymentsStatus(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/deployments/status`, { params }).pipe(this.unwrap());
  }

  getClusterDaemonSetsStatus(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/daemonsets/status`, { params }).pipe(this.unwrap());
  }

  getClusterReplicaSetsStatus(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/replicasets/status`, { params }).pipe(this.unwrap());
  }

  getClusterMemoryUsage(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/memory`, { params }).pipe(this.unwrap());
  }

  getClusterCoreUsage(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/cores`, { params }).pipe(this.unwrap());
  }

  getTopCpuPods(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/pods/top-cpu`, { params }).pipe(this.unwrap());
  }

  getTopCpuLimitPods(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/pods/top-cpu-limit`, { params }).pipe(this.unwrap());
  }

  getTopMemoryPods(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/pods/top-memory`, { params }).pipe(this.unwrap());
  }

  getTopMemoryLimitPods(host: string, st: string, et: string, namespace?: string): Observable<any> {
    const params = new HttpParams()
      .set('hostName', host)
      .set('st', st)
      .set('et', et);
    
    if(namespace){
      params.set('namespace', namespace);
    }
    return this.http.get(`${this.CLUSTER_URL}/pods/top-memory-limit`, { params }).pipe(this.unwrap());
  }

  /* ================= NODE METRICS ================= */

  private getNode(path: String, st: string, et: string, hostName: string, resolution?: string): Observable<any>{
    let params = new HttpParams()
    .set('st', st)
    .set('et',et)
    .set('hostName', hostName);

    if(resolution){
      params = params.set('resolution', resolution);
    }

    return this.http.get<any>(`${this.NODE_METRICS_URL}/${path}`, { params }).pipe(
      map(res =>{
        if(res?.serviceStatus !== 'Success'){
          throw new Error(res?.serviceError || 'Node metrics request failed');
        }
        return res.serviceResponse;
      })
    )
  }

  getNodeCpuMetrics(st: string, et: string, hostName: string, resolution?: string) {
    
   // return this.http.get(`${this.NODE_METRICS_URL}/cpu`, { params });

    return this.getNode('cpu',st,et,hostName,resolution);
  }

  getNodeMemoryMetrics(st: string, et: string, hostName: string, resolution?: string) {
    return this.getNode('memory',st,et,hostName,resolution);
  }

  getNodeMemoryWorkingSetMetrics(st: string, et: string, hostName: string, resolution?: string) {
  
    return this.getNode('memory/workingset',st,et,hostName,resolution);
  }

  getNodeNetworkRxMetrics(st: string, et: string, hostName: string, resolution?: string){
  
      return this.getNode('network/rx',st,et,hostName,resolution);

  }

  getNodeNetworkTxMetrics(st: string, et: string, hostName: string, resolution?: string) {

    return this.getNode('network/tx',st,et,hostName,resolution);
  }

  getNodeFilesystemMetrics(st: string, et: string, hostName: string, resolution?: string) {
 
    return this.getNode('filesystem',st,et,hostName,resolution);

  }

  getNodeInodeMetrics(st: string, et: string, hostName: string, resolution?: string) {

    return this.getNode('filesystem/inodes',st,et,hostName,resolution);
  }
  getNodeMetadata(st: string, et: string, hostName: string){

    return this.getNode('metadataNode',st,et,hostName);
  }

  getNodePodsAllocatedAllocatable(st: string, et: string, hostName: string){

    return this.getNode('podsAllocatedAllocatable',st,et,hostName);
  
  }

  // services

  

  getServiceNames(hostName: string, st: string, et: string, namespaces?: string[]): Observable<any>{
     const body = { st, et, hostName, namespaces };
    return this.http.post(`${this.SERVICE_METRICS_URL}/uniqueList`, body).pipe(this.unwrap());
  }

  getServicesMetaData(st: string, et: string, hostName: string, namespaces?: string[], serviceNames?: string[]): Observable<any> {
    const body = { st, et, hostName, namespaces, serviceNames };
    return this.http.post(`${this.SERVICE_METRICS_URL}/servicesMetaData`, body).pipe(this.unwrap());
  }


  // api server


  getApiserverRequestRate(hostName: string, st: string, et: string, resolution?: string) {
     let params = new HttpParams()
    .set('hostName', hostName)
    .set('st', st)
    .set('et', et);

  if (resolution) {
    params = params.set('resolution', resolution);
  }

  return this.http.get<any>(`${this.APISERVER_URL}/request-rate`, { params })
    .pipe(this.unwrap());
}
  

  getApiserverWatchEventSize(hostName: string, st: string, et: string, resolution?: string) {

    let params = new HttpParams()
    .set('hostName', hostName)
    .set('st', st)
    .set('et', et);

  if (resolution) {
    params = params.set('resolution', resolution);
  }

    return this.http.get<any>(
      `${this.APISERVER_URL}/watch-events-size`,
      {
        params
      }
    ).pipe(this.unwrap());
  }

  getApiserverRawMetricsText(hostName: string, st: string, et: string, resolution?: string) {
     let params = new HttpParams()
    .set('hostName', hostName)
    .set('st', st)
    .set('et', et);

  if (resolution) {
    params = params.set('resolution', resolution);
  }
    return this.http.get(
      `${this.APISERVER_URL}/rawApiServerMetrics`,{
        params
      }
    ).pipe(this.unwrap());
  }

  getApiserverEtcdObjectCountText(hostName: string, st: string, et: string) {
     let params = new HttpParams()
    .set('hostName', hostName)
    .set('st', st)
    .set('et', et);
    return this.http.get(
      `${this.APISERVER_URL}/etcd-object-count`,{
        params
      }
    ).pipe(this.unwrap());
  }

  // stateful sets

  /* ================= STATEFULSET METRICS ================= */

  getStatefulsetNames(hostName: string, st: string, et: string) {
    let params: any = { hostName, st, et };

    return this.http.get<any>(
      `${this.STATEFULSET_URL}/uniqueList`,
      { params }
    );
  }

  getStatefulsetReplicasObserved(hostName: string, st: string, et: string, namespace?: string, statefulSetName?: string) {
    let params: any = { hostName, st, et };
    if (namespace) params.namespace = namespace;
    if (statefulSetName) params.statefulSetName = statefulSetName;

    return this.http.get<any>(
      `${this.STATEFULSET_URL}/replicasObserved`,
      { params }
    );
  }

  getStatefulsetReplicasDesired(hostName: string, st: string, et: string, namespace?: string, statefulSetName?: string) {
    let params: any = { hostName, st, et };
    if (namespace) params.namespace = namespace;
    if (statefulSetName) params.statefulSetName = statefulSetName;

    return this.http.get<any>(
      `${this.STATEFULSET_URL}/replicasDesired`,
      { params }
    );
  }

  getStatefulsetReplicasReady(hostName: string, st: string, et: string, namespace?: string, statefulSetName?: string) {
    let params: any = { hostName, st, et };
    if (namespace) params.namespace = namespace;
    if (statefulSetName) params.statefulSetName = statefulSetName;

    return this.http.get<any>(
      `${this.STATEFULSET_URL}/replicasReady`,
      { params }
    );
  }

  getStatefulsetGenerationObserved(hostName: string, st: string, et: string, namespace?: string, statefulSetName?: string) {
    let params: any = { hostName, st, et };
    if (namespace) params.namespace = namespace;
    if (statefulSetName) params.statefulSetName = statefulSetName;

    return this.http.get<any>(
      `${this.STATEFULSET_URL}/generationObserved`,
      { params }
    );
  }

  getStatefulsetGenerationDesired(hostName: string, st: string, et: string, namespace?: string, statefulSetName?: string) {
    let params: any = { hostName, st, et };
    if (namespace) params.namespace = namespace;
    if (statefulSetName) params.statefulSetName = statefulSetName;

    return this.http.get<any>(
      `${this.STATEFULSET_URL}/generationDesired`,
      { params }
    );
  }

  getStatefulsetReplicasSummary(hostName: string, st: string, et: string, namespace?: string, statefulSetName?: string) {
    let params: any = { hostName, st, et };
    if (namespace) params.namespace = namespace;
    if (statefulSetName) params.statefulSetName = statefulSetName;

    return this.http.get<any>(
      `${this.STATEFULSET_URL}/replicasSummary`,
      { params }
    );
  }


  /* ================= DEPLOYMENT METRICS ================= */

  getDeploymentNames(hostName: string, st: string, et: string, namespaces?: string[]):Observable<any> {
    const body = { st, et, hostName, namespaces };

    return this.http.post<any>(
      `${this.DEPLOYMENT_METRICS_URL}/uniqueList`,
      body
    ).pipe(this.unwrap());
  }

    getDeploymentReplicasSummary(
    hostName: string,
    st: string,
    et: string,
    namespaces?: string[],
    deploymentName?: string[]
  ): Observable<any> {
   const body = { st, et, hostName, namespaces, deploymentName };

    return this.http.post(
      `${this.DEPLOYMENT_METRICS_URL}/replicasSummary`,body
    ).pipe(this.unwrap());
  }

  getDeploymentReplicasDesired(hostName: string, st: string, et: string, namespaces?: string[], deploymentName?: string[]): Observable<any> {
    const body = { st, et, hostName, namespaces, deploymentName };

    return this.http.post(
      `${this.DEPLOYMENT_METRICS_URL}/replicasDesired`,body
    ).pipe(this.unwrap());
  }

  getDeploymentReplicasAvailable(hostName: string, st: string, et: string, namespaces?: string[], deploymentName?: string[]): Observable<any> {
    const body = { st, et, hostName, namespaces, deploymentName };

    return this.http.post(
      `${this.DEPLOYMENT_METRICS_URL}/replicasAvailable`,body
    ).pipe(this.unwrap());
  }

  getDeploymentReplicasUnavailable(hostName: string, st: string, et: string, namespaces?: string[], deploymentName?: string[]): Observable<any> {
     const body = { st, et, hostName, namespaces, deploymentName };

    return this.http.post(
      `${this.DEPLOYMENT_METRICS_URL}/replicasUnavailable`,body
    ).pipe(this.unwrap());
  }

  getDeploymentReplicasUpdated(hostName: string, st: string, et: string, namespaces?: string[], deploymentName?: string[]): Observable<any> {
     const body = { st, et, hostName, namespaces, deploymentName };

    return this.http.post(
      `${this.DEPLOYMENT_METRICS_URL}/replicasUpdated`,body
    ).pipe(this.unwrap());
  }

  /* ================= DAEMONSET METRICS ================= */

  getDaemonSetsNames(hostName: string, st: string, et: string, namespaces?: string[]) : Observable<any> {
    const body = { st, et, hostName, namespaces };

    return this.http.post<any>(
      `${this.DAEMONSET_METRICS_URL}/uniqueList`,
      body
    ).pipe(this.unwrap());
  }


  getDaemonSetReplicasSummary(
    hostName: string,
    st: string,
    et: string,
    namespaces?: string[],
    daemonSetName?: string[]
  ) : Observable<any>{ 
    const body = { st, et, hostName, namespaces, daemonSetName };

    return this.http.post(
      `${this.DAEMONSET_METRICS_URL}/replicasSummary`,
      body
    ).pipe(this.unwrap()) ;
  }

  getDaemonSetReplicasDesired(hostName: string, st: string, et: string, namespaces?: string[], daemonSetName?: string[]) : Observable<any> {
   const body = { st, et, hostName, namespaces, daemonSetName };

    return this.http.post(
      `${this.DAEMONSET_METRICS_URL}/replicasDesired`,body
    ).pipe(this.unwrap());
  }

  getDaemonSetReplicasAvailable(hostName: string, st: string, et: string, namespaces?: string[], daemonSetName?: string[]) : Observable<any> {
  const body = { st, et, hostName, namespaces, daemonSetName };

    return this.http.post(
      `${this.DAEMONSET_METRICS_URL}/replicasAvailable`,
      body
    ).pipe(this.unwrap());
  }

  getDaemonSetReplicasUnavailable(hostName: string, st: string, et: string, namespaces?: string[], daemonSetName?: string[]): Observable<any> {
    const body = { st, et, hostName, namespaces, daemonSetName };

    return this.http.post(
      `${this.DAEMONSET_METRICS_URL}/replicasUnavailable`,
      body
    ).pipe(this.unwrap());
  }

  getDaemonSetReplicasReady(hostName: string, st: string, et: string, namespaces?: string[], daemonSetName?: string[]): Observable<any>{
   const body = { st, et, hostName, namespaces, daemonSetName };

    return this.http.post(
      `${this.DAEMONSET_METRICS_URL}/replicasReady`,body
    ).pipe(this.unwrap());
  }


  /* ================= PV / PVC METRICS ================= */

  getPersistentVolumesInfo(
    hostName: string,
    st: string,
    et: string,
    persistentVolumeName?: string[],
    persistentVolumeClaimName?: string[]
  ) : Observable<any>{
     const body = { st, et, hostName, persistentVolumeName, persistentVolumeClaimName };

    return this.http.post(
      `${this.PVPVC_METRICS_URL}/volumesInformation`,
      body
    ).pipe(this.unwrap());
  }

  getPersistentVolumeClaimsInfo(
    hostName: string,
    st: string,
    et: string,
    persistentVolumeClaimName?: string[],
    persistentVolumeName?: string[]
  ): Observable<any> {
    const body = { st, et, hostName, persistentVolumeName, persistentVolumeClaimName };

    return this.http.post(
      `${this.PVPVC_METRICS_URL}/volumesClaimsInformation`,
      body
    ).pipe(this.unwrap());
  }


}


