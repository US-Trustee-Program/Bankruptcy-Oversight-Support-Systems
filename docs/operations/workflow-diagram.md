# GitHub Actions Workflow Analysis

## Summary

- **Total Workflows**: 38
- **Main Workflows**: 19
- **Reusable Workflows**: 19

## Legend

The diagrams use color coding to distinguish different types of workflow components:

**Triggers** - Event triggers that start workflows:

```mermaid
flowchart LR
    trigger_example(["trigger (push, schedule, etc.)"])
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    class trigger_example trigger
```

**Main Workflows** - Primary workflow files that can be triggered directly:

```mermaid
flowchart LR
    main_workflow_example["Main Workflow"]
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    class main_workflow_example mainWorkflow
```

**Reusable Workflows** - Workflow files that are called by other workflows:

```mermaid
flowchart LR
    reusable_workflow_example["Reusable Workflow"]
    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    class reusable_workflow_example reusable
```

**Jobs** - Individual jobs within workflows showing internal dependencies:

```mermaid
flowchart LR
    job_example["job-name"]
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000
    class job_example job
```

## Workflow Flow Diagrams by Trigger

### Delete Triggered Workflows

Workflows triggered by `delete`:

- **Clean up Flexion Azure Resources** (`azure-remove-branch.yml`)

```mermaid
flowchart LR
    trigger_delete(["delete"])
    azure_remove_branch_yml["Clean up Flexion Azure Resources"]
    azure_remove_branch_yml_list["list"]
    azure_remove_branch_yml_check["check"]
    azure_remove_branch_yml_relay["relay"]
    azure_remove_branch_yml_notify["notify"]
    azure_remove_branch_yml_clean_up["clean-up"]
    azure_remove_branch_yml_assert_clean_state["assert-clean-state"]

    trigger_delete --> azure_remove_branch_yml
    azure_remove_branch_yml --> azure_remove_branch_yml_list
    azure_remove_branch_yml --> azure_remove_branch_yml_check
    azure_remove_branch_yml --> azure_remove_branch_yml_relay
    azure_remove_branch_yml --> azure_remove_branch_yml_notify
    azure_remove_branch_yml --> azure_remove_branch_yml_clean_up
    azure_remove_branch_yml --> azure_remove_branch_yml_assert_clean_state

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_delete trigger
    class azure_remove_branch_yml mainWorkflow
    class azure_remove_branch_yml_list job
    class azure_remove_branch_yml_check job
    class azure_remove_branch_yml_relay job
    class azure_remove_branch_yml_notify job
    class azure_remove_branch_yml_clean_up job
    class azure_remove_branch_yml_assert_clean_state job
```

### Pull_request Triggered Workflows

Workflows triggered by `pull_request`:

- **Pull Request E2E Validation** (`pr-validation.yml`)

```mermaid
flowchart LR
    trigger_pull_request(["pull_request"])
    pr_validation_yml["Pull Request E2E Validation"]
    pr_validation_yml_run_e2e_tests["run-e2e-tests"]

    trigger_pull_request --> pr_validation_yml
    pr_validation_yml --> pr_validation_yml_run_e2e_tests

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_pull_request trigger
    class pr_validation_yml mainWorkflow
    class pr_validation_yml_run_e2e_tests job
```

### Push Triggered Workflows

Workflows triggered by `push`:

- **Build Playwright msedge Image** (`build-playwright-msedge-image.yml`)
- **Deploy GitHub Pages** (`deploy-pages.yml`)
- **LaunchDarkly Code References** (`launchdarkly-code-references.yml`)
- **Continuous Deployment** (`continuous-deployment.yml`)

```mermaid
flowchart LR
    trigger_push(["push"])
    build_playwright_msedge_image_yml["Build Playwright msedge Image"]
    build_playwright_msedge_image_yml_build_and_push["build-and-push"]
    deploy_pages_yml["Deploy GitHub Pages"]
    deploy_pages_yml_build["build"]
    deploy_pages_yml_deploy["deploy"]
    deploy_pages_yml_post_headline["Post DORA headline to Slack"]
    launchdarkly_code_references_yml["LaunchDarkly Code References"]
    launchdarkly_code_references_yml_find_code_references["find-code-references"]
    continuous_deployment_yml["Continuous Deployment"]
    continuous_deployment_yml_setup["Setup"]
    reusable_build_info_yml["reusable-build-info.yml"]
    reusable_build_info_yml_build_info["Run Info"]
    continuous_deployment_yml_accessibility_test["accessibility-test"]
    reusable_accessibility_yml["reusable-accessibility.yml"]
    reusable_accessibility_yml_playwright_accessibility_test["playwright-accessibility-test"]
    continuous_deployment_yml_unit_test_frontend["unit-test-frontend"]
    reusable_unit_test_yml["reusable-unit-test.yml"]
    reusable_unit_test_yml_unit_test["Unit test ${{ inputs.path }}"]
    continuous_deployment_yml_unit_test_backend["unit-test-backend"]
    continuous_deployment_yml_unit_test_common["unit-test-common"]
    continuous_deployment_yml_knip["knip"]
    reusable_knip_yml["reusable-knip.yml"]
    reusable_knip_yml_knip["Knip"]
    continuous_deployment_yml_lint["lint"]
    reusable_lint_yml["reusable-lint.yml"]
    reusable_lint_yml_lint["Lint"]
    continuous_deployment_yml_typecheck["typecheck"]
    reusable_typecheck_yml["reusable-typecheck.yml"]
    reusable_typecheck_yml_typecheck["TypeScript"]
    continuous_deployment_yml_verify_bundle_deps["verify-bundle-deps"]
    reusable_verify_bundle_deps_yml["reusable-verify-bundle-deps.yml"]
    reusable_verify_bundle_deps_yml_verify_bundle_deps["Bundle Dependencies"]
    continuous_deployment_yml_security_scan["Security"]
    sub_security_scan_yml["sub-security-scan.yml"]
    sub_security_scan_yml_sca_scan["SCA Scan"]
    sub_security_scan_yml_sast_scan["SAST Scan"]
    continuous_deployment_yml_build["Build"]
    sub_build_yml["sub-build.yml"]
    sub_build_yml_build_frontend_predeployment["Build Frontend Predeployment"]
    reusable_build_frontend_yml["reusable-build-frontend.yml"]
    reusable_build_frontend_yml_build_frontend["build-frontend"]
    sub_build_yml_backend["backend"]
    continuous_deployment_yml_deploy["Cloud Resource Deployment"]
    sub_deploy_yml["sub-deploy.yml"]
    sub_deploy_yml_deploy_infra["Azure Infrastructure"]
    reusable_deploy_yml["reusable-deploy.yml"]
    reusable_deploy_yml_deploy_azure_infrastructure["deploy-azure-infrastructure"]
    sub_deploy_yml_build_frontend_deployment_artifact["Build Frontend for deployment"]
    sub_deploy_yml_deploy_supporting_infrastructure["Supporting Infrastructure"]
    reusable_infrastructure_deploy_yml["reusable-infrastructure-deploy.yml"]
    reusable_infrastructure_deploy_yml_deploy_log_analytics_workspace["deploy-log-analytics-workspace"]
    reusable_infrastructure_deploy_yml_deploy_db["deploy-db"]
    sub_deploy_yml_deploy_code_slot["Slot Code Deployment"]
    sub_deploy_code_slot_yml["sub-deploy-code-slot.yml"]
    sub_deploy_code_slot_yml_deploy_code["Slot Code Deployment"]
    sub_deploy_code_yml["sub-deploy-code.yml"]
    sub_deploy_code_yml_deploy_webapp["deploy-webapp"]
    sub_deploy_code_yml_deploy_api["deploy-api"]
    sub_deploy_code_yml_deploy_dataflows_app["deploy-dataflows-app"]
    sub_deploy_code_yml_endpoint_test_application["endpoint-test-application"]
    reusable_endpoint_test_yml["reusable-endpoint-test.yml"]
    reusable_endpoint_test_yml_endpoint_test_application["endpoint-test-application"]
    sub_deploy_code_yml_enable_access["enable-access"]
    sub_deploy_code_slot_yml_deploy_webapp_slot["deploy-webapp-slot"]
    sub_deploy_code_slot_yml_deploy_api_slot["deploy-api-slot"]
    sub_deploy_code_slot_yml_deploy_dataflows_slot["deploy-dataflows-slot"]
    sub_deploy_code_slot_yml_endpoint_test_application_slot["endpoint-test-application-slot"]
    sub_deploy_code_slot_yml_execute_e2e_test["execute-e2e-test"]
    reusable_e2e_yml["reusable-e2e.yml"]
    reusable_e2e_yml_playwright_e2e_test["playwright-e2e-test"]
    sub_deploy_code_slot_yml_swap_webapp_deployment_slot["swap-webapp-deployment-slot"]
    sub_deploy_code_slot_yml_swap_nodeapi_deployment_slot["swap-nodeapi-deployment-slot"]
    sub_deploy_code_slot_yml_swap_dataflows_app_deployment_slot["swap-dataflows-app-deployment-slot"]
    sub_deploy_code_slot_yml_endpoint_test_application_post_swap["endpoint-test-application-post-swap"]
    sub_deploy_code_slot_yml_enable_access["enable-access"]

    trigger_push --> build_playwright_msedge_image_yml
    build_playwright_msedge_image_yml --> build_playwright_msedge_image_yml_build_and_push
    trigger_push --> deploy_pages_yml
    deploy_pages_yml --> deploy_pages_yml_build
    deploy_pages_yml --> deploy_pages_yml_deploy
    deploy_pages_yml --> deploy_pages_yml_post_headline
    trigger_push --> launchdarkly_code_references_yml
    launchdarkly_code_references_yml --> launchdarkly_code_references_yml_find_code_references
    trigger_push --> continuous_deployment_yml
    continuous_deployment_yml --> continuous_deployment_yml_setup
    reusable_build_info_yml --> reusable_build_info_yml_build_info
    continuous_deployment_yml_setup --> reusable_build_info_yml
    continuous_deployment_yml --> continuous_deployment_yml_accessibility_test
    reusable_accessibility_yml --> reusable_accessibility_yml_playwright_accessibility_test
    continuous_deployment_yml_accessibility_test --> reusable_accessibility_yml
    continuous_deployment_yml --> continuous_deployment_yml_unit_test_frontend
    reusable_unit_test_yml --> reusable_unit_test_yml_unit_test
    continuous_deployment_yml_unit_test_frontend --> reusable_unit_test_yml
    continuous_deployment_yml --> continuous_deployment_yml_unit_test_backend
    continuous_deployment_yml_unit_test_backend --> reusable_unit_test_yml
    continuous_deployment_yml --> continuous_deployment_yml_unit_test_common
    continuous_deployment_yml_unit_test_common --> reusable_unit_test_yml
    continuous_deployment_yml --> continuous_deployment_yml_knip
    reusable_knip_yml --> reusable_knip_yml_knip
    continuous_deployment_yml_knip --> reusable_knip_yml
    continuous_deployment_yml --> continuous_deployment_yml_lint
    reusable_lint_yml --> reusable_lint_yml_lint
    continuous_deployment_yml_lint --> reusable_lint_yml
    continuous_deployment_yml --> continuous_deployment_yml_typecheck
    reusable_typecheck_yml --> reusable_typecheck_yml_typecheck
    continuous_deployment_yml_typecheck --> reusable_typecheck_yml
    continuous_deployment_yml --> continuous_deployment_yml_verify_bundle_deps
    reusable_verify_bundle_deps_yml --> reusable_verify_bundle_deps_yml_verify_bundle_deps
    continuous_deployment_yml_verify_bundle_deps --> reusable_verify_bundle_deps_yml
    continuous_deployment_yml --> continuous_deployment_yml_security_scan
    sub_security_scan_yml --> sub_security_scan_yml_sca_scan
    sub_security_scan_yml --> sub_security_scan_yml_sast_scan
    continuous_deployment_yml_security_scan --> sub_security_scan_yml
    continuous_deployment_yml --> continuous_deployment_yml_build
    sub_build_yml --> sub_build_yml_build_frontend_predeployment
    reusable_build_frontend_yml --> reusable_build_frontend_yml_build_frontend
    sub_build_yml_build_frontend_predeployment --> reusable_build_frontend_yml
    sub_build_yml --> sub_build_yml_backend
    continuous_deployment_yml_build --> sub_build_yml
    continuous_deployment_yml --> continuous_deployment_yml_deploy
    sub_deploy_yml --> sub_deploy_yml_deploy_infra
    reusable_deploy_yml --> reusable_deploy_yml_deploy_azure_infrastructure
    sub_deploy_yml_deploy_infra --> reusable_deploy_yml
    sub_deploy_yml --> sub_deploy_yml_build_frontend_deployment_artifact
    sub_deploy_yml_build_frontend_deployment_artifact --> reusable_build_frontend_yml
    sub_deploy_yml --> sub_deploy_yml_deploy_supporting_infrastructure
    reusable_infrastructure_deploy_yml --> reusable_infrastructure_deploy_yml_deploy_log_analytics_workspace
    reusable_infrastructure_deploy_yml --> reusable_infrastructure_deploy_yml_deploy_db
    sub_deploy_yml_deploy_supporting_infrastructure --> reusable_infrastructure_deploy_yml
    sub_deploy_yml --> sub_deploy_yml_deploy_code_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_code
    sub_deploy_code_yml --> sub_deploy_code_yml_deploy_webapp
    sub_deploy_code_yml --> sub_deploy_code_yml_deploy_api
    sub_deploy_code_yml --> sub_deploy_code_yml_deploy_dataflows_app
    sub_deploy_code_yml --> sub_deploy_code_yml_endpoint_test_application
    reusable_endpoint_test_yml --> reusable_endpoint_test_yml_endpoint_test_application
    sub_deploy_code_yml_endpoint_test_application --> reusable_endpoint_test_yml
    sub_deploy_code_yml --> sub_deploy_code_yml_enable_access
    sub_deploy_code_slot_yml_deploy_code --> sub_deploy_code_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_webapp_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_api_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_dataflows_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_endpoint_test_application_slot
    sub_deploy_code_slot_yml_endpoint_test_application_slot --> reusable_endpoint_test_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_execute_e2e_test
    reusable_e2e_yml --> reusable_e2e_yml_playwright_e2e_test
    sub_deploy_code_slot_yml_execute_e2e_test --> reusable_e2e_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_swap_webapp_deployment_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_swap_nodeapi_deployment_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_swap_dataflows_app_deployment_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_endpoint_test_application_post_swap
    sub_deploy_code_slot_yml_endpoint_test_application_post_swap --> reusable_endpoint_test_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_enable_access
    sub_deploy_yml_deploy_code_slot --> sub_deploy_code_slot_yml
    continuous_deployment_yml_deploy --> sub_deploy_yml

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_push trigger
    class build_playwright_msedge_image_yml mainWorkflow
    class build_playwright_msedge_image_yml_build_and_push job
    class deploy_pages_yml mainWorkflow
    class deploy_pages_yml_build job
    class deploy_pages_yml_deploy job
    class deploy_pages_yml_post_headline job
    class launchdarkly_code_references_yml mainWorkflow
    class launchdarkly_code_references_yml_find_code_references job
    class continuous_deployment_yml mainWorkflow
    class continuous_deployment_yml_setup job
    class reusable_build_info_yml reusable
    class reusable_build_info_yml_build_info job
    class continuous_deployment_yml_accessibility_test job
    class reusable_accessibility_yml reusable
    class reusable_accessibility_yml_playwright_accessibility_test job
    class continuous_deployment_yml_unit_test_frontend job
    class reusable_unit_test_yml reusable
    class reusable_unit_test_yml_unit_test job
    class continuous_deployment_yml_unit_test_backend job
    class continuous_deployment_yml_unit_test_common job
    class continuous_deployment_yml_knip job
    class reusable_knip_yml reusable
    class reusable_knip_yml_knip job
    class continuous_deployment_yml_lint job
    class reusable_lint_yml reusable
    class reusable_lint_yml_lint job
    class continuous_deployment_yml_typecheck job
    class reusable_typecheck_yml reusable
    class reusable_typecheck_yml_typecheck job
    class continuous_deployment_yml_verify_bundle_deps job
    class reusable_verify_bundle_deps_yml reusable
    class reusable_verify_bundle_deps_yml_verify_bundle_deps job
    class continuous_deployment_yml_security_scan job
    class sub_security_scan_yml reusable
    class sub_security_scan_yml_sca_scan job
    class sub_security_scan_yml_sast_scan job
    class continuous_deployment_yml_build job
    class sub_build_yml reusable
    class sub_build_yml_build_frontend_predeployment job
    class reusable_build_frontend_yml reusable
    class reusable_build_frontend_yml_build_frontend job
    class sub_build_yml_backend job
    class continuous_deployment_yml_deploy job
    class sub_deploy_yml reusable
    class sub_deploy_yml_deploy_infra job
    class reusable_deploy_yml reusable
    class reusable_deploy_yml_deploy_azure_infrastructure job
    class sub_deploy_yml_build_frontend_deployment_artifact job
    class sub_deploy_yml_deploy_supporting_infrastructure job
    class reusable_infrastructure_deploy_yml reusable
    class reusable_infrastructure_deploy_yml_deploy_log_analytics_workspace job
    class reusable_infrastructure_deploy_yml_deploy_db job
    class sub_deploy_yml_deploy_code_slot job
    class sub_deploy_code_slot_yml reusable
    class sub_deploy_code_slot_yml_deploy_code job
    class sub_deploy_code_yml reusable
    class sub_deploy_code_yml_deploy_webapp job
    class sub_deploy_code_yml_deploy_api job
    class sub_deploy_code_yml_deploy_dataflows_app job
    class sub_deploy_code_yml_endpoint_test_application job
    class reusable_endpoint_test_yml reusable
    class reusable_endpoint_test_yml_endpoint_test_application job
    class sub_deploy_code_yml_enable_access job
    class sub_deploy_code_slot_yml_deploy_webapp_slot job
    class sub_deploy_code_slot_yml_deploy_api_slot job
    class sub_deploy_code_slot_yml_deploy_dataflows_slot job
    class sub_deploy_code_slot_yml_endpoint_test_application_slot job
    class sub_deploy_code_slot_yml_execute_e2e_test job
    class reusable_e2e_yml reusable
    class reusable_e2e_yml_playwright_e2e_test job
    class sub_deploy_code_slot_yml_swap_webapp_deployment_slot job
    class sub_deploy_code_slot_yml_swap_nodeapi_deployment_slot job
    class sub_deploy_code_slot_yml_swap_dataflows_app_deployment_slot job
    class sub_deploy_code_slot_yml_endpoint_test_application_post_swap job
    class sub_deploy_code_slot_yml_enable_access job
```

##### Continuous Deployment - Job Dependencies

This diagram shows the explicit and implicit dependencies between jobs in the continuous deployment
workflow:

```mermaid
flowchart LR
    subgraph "External Inputs"
        Secrets["Secrets"]
        Secrets_AZURE_SUBSCRIPTION["AZURE_SUBSCRIPTION"]
        Secrets_AZ_ACTION_GROUP_NAME["AZ_ACTION_GROUP_NAME"]
        Secrets_AZ_CLIENT_ID["AZ_CLIENT_ID"]
        Secrets_AZ_LOCATION["AZ_LOCATION"]
        Secrets_AZ_SECURITY_SCAN_CLIENT_ID["AZ_SECURITY_SCAN_CLIENT_ID"]
        Secrets_AZ_SQL_IDENTITY_NAME["AZ_SQL_IDENTITY_NAME"]
        Secrets_AZ_SQL_SERVER_NAME["AZ_SQL_SERVER_NAME"]
        Secrets_AZ_SUBSCRIPTION_ID["AZ_SUBSCRIPTION_ID"]
        Secrets_AZ_TENANT_ID["AZ_TENANT_ID"]
        Secrets_LD_DEVELOPMENT_CLIENT_ID["LD_DEVELOPMENT_CLIENT_ID"]
        Secrets_MSSQL_PASS["MSSQL_PASS"]
        Secrets_OKTA_PASSWORD["OKTA_PASSWORD"]
        Secrets_OKTA_USER_NAME["OKTA_USER_NAME"]
        Secrets_USTP_ISSUE_COLLECTOR_HASH["USTP_ISSUE_COLLECTOR_HASH"]
        Variables["Variables"]
        Variables_CAMS_BASE_PATH["CAMS_BASE_PATH"]
        Variables_CAMS_LAUNCH_DARKLY_ENV["CAMS_LAUNCH_DARKLY_ENV"]
        Variables_CAMS_SERVER_PORT["CAMS_SERVER_PORT"]
        Variables_CAMS_SERVER_PROTOCOL["CAMS_SERVER_PROTOCOL"]
    end

    subgraph continuous_deployment_workflow["Continuous Deployment"]
        subgraph setup_subgraph["Setup"]
            setup_vars["AZ_CLIENT_ID<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID"]
        end
        accessibility_test["accessibility-test"]
        unit_test_frontend["unit-test-frontend"]
        unit_test_backend["unit-test-backend"]
        unit_test_common["unit-test-common"]
        knip["knip"]
        lint["lint"]
        typecheck["typecheck"]
        verify_bundle_deps["verify-bundle-deps"]
        subgraph security_scan_subgraph["Security"]
            security_scan_vars["AZ_SECURITY_SCAN_CLIENT_ID<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID"]
        end
        subgraph build_subgraph["Build"]
            build_vars["AZ_CLIENT_ID<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID<br/>CAMS_BASE_PATH<br/>CAMS_LAUNCH_DARKLY_ENV<br/>CAMS_SERVER_PORT<br/>CAMS_SERVER_PROTOCOL<br/>LD_DEVELOPMENT_CLIENT_ID<br/>apiFunctionName<br/>dataflowsFunctionName<br/>ghaEnvironment<br/>webappName"]
        end
        subgraph deploy_subgraph["Cloud Resource Deployment"]
            deploy_vars["AZURE_SUBSCRIPTION<br/>AZ_ACTION_GROUP_NAME<br/>AZ_CLIENT_ID<br/>AZ_LOCATION<br/>AZ_SQL_IDENTITY_NAME<br/>AZ_SQL_SERVER_NAME<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID<br/>LD_DEVELOPMENT_CLIENT_ID<br/>MSSQL_PASS<br/>OKTA_PASSWORD<br/>OKTA_USER_NAME<br/>USTP_ISSUE_COLLECTOR_HASH<br/>apiFunctionName<br/>dataflowsFunctionName<br/>deployVnet<br/>environmentHash<br/>ghaEnvironment<br/>initialDeployment<br/>stackName<br/>webappName"]
        end
    end

        Secrets --> Secrets_AZURE_SUBSCRIPTION
        Secrets --> Secrets_AZ_ACTION_GROUP_NAME
        Secrets --> Secrets_AZ_CLIENT_ID
        Secrets --> Secrets_AZ_LOCATION
        Secrets --> Secrets_AZ_SECURITY_SCAN_CLIENT_ID
        Secrets --> Secrets_AZ_SQL_IDENTITY_NAME
        Secrets --> Secrets_AZ_SQL_SERVER_NAME
        Secrets --> Secrets_AZ_SUBSCRIPTION_ID
        Secrets --> Secrets_AZ_TENANT_ID
        Secrets --> Secrets_LD_DEVELOPMENT_CLIENT_ID
        Secrets --> Secrets_MSSQL_PASS
        Secrets --> Secrets_OKTA_PASSWORD
        Secrets --> Secrets_OKTA_USER_NAME
        Secrets --> Secrets_USTP_ISSUE_COLLECTOR_HASH
        Variables --> Variables_CAMS_BASE_PATH
        Variables --> Variables_CAMS_LAUNCH_DARKLY_ENV
        Variables --> Variables_CAMS_SERVER_PORT
        Variables --> Variables_CAMS_SERVER_PROTOCOL
    Secrets_AZURE_SUBSCRIPTION -.-> deploy_subgraph
    Secrets_AZ_ACTION_GROUP_NAME -.-> deploy_subgraph
    Secrets_AZ_CLIENT_ID -.-> build_subgraph
    Secrets_AZ_CLIENT_ID -.-> deploy_subgraph
    Secrets_AZ_CLIENT_ID -.-> setup_subgraph
    Secrets_AZ_LOCATION -.-> deploy_subgraph
    Secrets_AZ_SECURITY_SCAN_CLIENT_ID -.-> security_scan_subgraph
    Secrets_AZ_SQL_IDENTITY_NAME -.-> deploy_subgraph
    Secrets_AZ_SQL_SERVER_NAME -.-> deploy_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> build_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> deploy_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> security_scan_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> setup_subgraph
    Secrets_AZ_TENANT_ID -.-> build_subgraph
    Secrets_AZ_TENANT_ID -.-> deploy_subgraph
    Secrets_AZ_TENANT_ID -.-> security_scan_subgraph
    Secrets_AZ_TENANT_ID -.-> setup_subgraph
    Secrets_LD_DEVELOPMENT_CLIENT_ID -.-> build_subgraph
    Secrets_LD_DEVELOPMENT_CLIENT_ID -.-> deploy_subgraph
    Secrets_MSSQL_PASS -.-> deploy_subgraph
    Secrets_OKTA_PASSWORD -.-> deploy_subgraph
    Secrets_OKTA_USER_NAME -.-> deploy_subgraph
    Secrets_USTP_ISSUE_COLLECTOR_HASH -.-> deploy_subgraph
    Variables_CAMS_BASE_PATH -.-> build_subgraph
    Variables_CAMS_LAUNCH_DARKLY_ENV -.-> build_subgraph
    Variables_CAMS_SERVER_PORT -.-> build_subgraph
    Variables_CAMS_SERVER_PROTOCOL -.-> build_subgraph
    accessibility_test ==>|"needs"| deploy_subgraph
    build_subgraph ==>|"needs"| deploy_subgraph
    knip ==>|"needs"| deploy_subgraph
    lint ==>|"needs"| deploy_subgraph
    security_scan_subgraph ==>|"needs"| deploy_subgraph
    setup_subgraph ==>|"needs"| build_subgraph
    setup_subgraph ==>|"needs"| deploy_subgraph
    typecheck ==>|"needs"| deploy_subgraph
    unit_test_backend ==>|"needs"| deploy_subgraph
    unit_test_common ==>|"needs"| deploy_subgraph
    unit_test_frontend ==>|"needs"| deploy_subgraph
    verify_bundle_deps ==>|"needs"| deploy_subgraph

    classDef external fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,fill-opacity:0.15,stroke:#f3e5f5,stroke-width:1px,color:#ffffff
    classDef jobSubgraph fill:#f1f8e9,stroke:#33691e,stroke-width:2px,color:#000000
    class continuous_deployment_workflow mainWorkflow
    class Secrets external
    class Variables external
    class accessibility_test job
    class build_subgraph jobSubgraph
    class deploy_subgraph jobSubgraph
    class knip job
    class lint job
    class security_scan_subgraph jobSubgraph
    class setup_subgraph jobSubgraph
    class typecheck job
    class unit_test_backend job
    class unit_test_common job
    class unit_test_frontend job
    class verify_bundle_deps job
```

### Schedule Triggered Workflows

Workflows triggered by `schedule`:

- **Build Playwright msedge Image** (`build-playwright-msedge-image.yml`)
- **DORA Metrics** (`dora-metrics.yml`)
- **Clean up Flexion Azure Resources** (`azure-remove-branch.yml`)
- **Prune E2E Image Cache** (`prune-e2e-image-cache.yml`)
- **Refresh E2E Base Image Cache** (`refresh-e2e-base-images.yml`)
- **Constrained Test Report** (`constrained-test-report.yml`)
- **Build Custom Azure CLI Runner Image** (`build-azure-cli-image.yml`)
- **Stand Alone DAST Scan** (`dast-scan.yml`)

```mermaid
flowchart LR
    trigger_schedule(["schedule"])
    build_playwright_msedge_image_yml["Build Playwright msedge Image"]
    build_playwright_msedge_image_yml_build_and_push["build-and-push"]
    dora_metrics_yml["DORA Metrics"]
    dora_metrics_yml_deployment_frequency["Report deployment frequency"]
    reusable_dora_metrics_report_yml["reusable-dora-metrics-report.yml"]
    reusable_dora_metrics_report_yml_report["report"]
    dora_metrics_yml_change_lead_time["Report change lead time"]
    dora_metrics_yml_change_failure_rate["Report change failure rate"]
    dora_metrics_yml_mttr["Report mean time to restore"]
    dora_metrics_yml_history["Download stored runs"]
    dora_metrics_yml_docs_page["Render docs page"]
    dora_metrics_yml_publish["Publish reports to storage"]
    azure_remove_branch_yml["Clean up Flexion Azure Resources"]
    azure_remove_branch_yml_list["list"]
    azure_remove_branch_yml_check["check"]
    azure_remove_branch_yml_relay["relay"]
    azure_remove_branch_yml_notify["notify"]
    azure_remove_branch_yml_clean_up["clean-up"]
    azure_remove_branch_yml_assert_clean_state["assert-clean-state"]
    prune_e2e_image_cache_yml["Prune E2E Image Cache"]
    prune_e2e_image_cache_yml_prune["Delete e2e-deps images older than 30 days"]
    refresh_e2e_base_images_yml["Refresh E2E Base Image Cache"]
    refresh_e2e_base_images_yml_refresh["Re-cache upstream base images to ghcr.io"]
    constrained_test_report_yml["Constrained Test Report"]
    constrained_test_report_yml_constrained_test_report["Backend Constrained Test Report"]
    build_azure_cli_image_yml["Build Custom Azure CLI Runner Image"]
    build_azure_cli_image_yml_build_and_push["build-and-push"]
    dast_scan_yml["Stand Alone DAST Scan"]
    dast_scan_yml_setup["Setup"]
    reusable_build_info_yml["reusable-build-info.yml"]
    reusable_build_info_yml_build_info["Run Info"]
    dast_scan_yml_execute_dast_scan["execute-dast-scan"]
    reusable_dast_yml["reusable-dast.yml"]
    reusable_dast_yml_zap_dast_scan["zap-dast-scan"]

    trigger_schedule --> build_playwright_msedge_image_yml
    build_playwright_msedge_image_yml --> build_playwright_msedge_image_yml_build_and_push
    trigger_schedule --> dora_metrics_yml
    dora_metrics_yml --> dora_metrics_yml_deployment_frequency
    reusable_dora_metrics_report_yml --> reusable_dora_metrics_report_yml_report
    dora_metrics_yml_deployment_frequency --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_change_lead_time
    dora_metrics_yml_change_lead_time --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_change_failure_rate
    dora_metrics_yml_change_failure_rate --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_mttr
    dora_metrics_yml_mttr --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_history
    dora_metrics_yml --> dora_metrics_yml_docs_page
    dora_metrics_yml --> dora_metrics_yml_publish
    trigger_schedule --> azure_remove_branch_yml
    azure_remove_branch_yml --> azure_remove_branch_yml_list
    azure_remove_branch_yml --> azure_remove_branch_yml_check
    azure_remove_branch_yml --> azure_remove_branch_yml_relay
    azure_remove_branch_yml --> azure_remove_branch_yml_notify
    azure_remove_branch_yml --> azure_remove_branch_yml_clean_up
    azure_remove_branch_yml --> azure_remove_branch_yml_assert_clean_state
    trigger_schedule --> prune_e2e_image_cache_yml
    prune_e2e_image_cache_yml --> prune_e2e_image_cache_yml_prune
    trigger_schedule --> refresh_e2e_base_images_yml
    refresh_e2e_base_images_yml --> refresh_e2e_base_images_yml_refresh
    trigger_schedule --> constrained_test_report_yml
    constrained_test_report_yml --> constrained_test_report_yml_constrained_test_report
    trigger_schedule --> build_azure_cli_image_yml
    build_azure_cli_image_yml --> build_azure_cli_image_yml_build_and_push
    trigger_schedule --> dast_scan_yml
    dast_scan_yml --> dast_scan_yml_setup
    reusable_build_info_yml --> reusable_build_info_yml_build_info
    dast_scan_yml_setup --> reusable_build_info_yml
    dast_scan_yml --> dast_scan_yml_execute_dast_scan
    reusable_dast_yml --> reusable_dast_yml_zap_dast_scan
    dast_scan_yml_execute_dast_scan --> reusable_dast_yml

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_schedule trigger
    class build_playwright_msedge_image_yml mainWorkflow
    class build_playwright_msedge_image_yml_build_and_push job
    class dora_metrics_yml mainWorkflow
    class dora_metrics_yml_deployment_frequency job
    class reusable_dora_metrics_report_yml reusable
    class reusable_dora_metrics_report_yml_report job
    class dora_metrics_yml_change_lead_time job
    class dora_metrics_yml_change_failure_rate job
    class dora_metrics_yml_mttr job
    class dora_metrics_yml_history job
    class dora_metrics_yml_docs_page job
    class dora_metrics_yml_publish job
    class azure_remove_branch_yml mainWorkflow
    class azure_remove_branch_yml_list job
    class azure_remove_branch_yml_check job
    class azure_remove_branch_yml_relay job
    class azure_remove_branch_yml_notify job
    class azure_remove_branch_yml_clean_up job
    class azure_remove_branch_yml_assert_clean_state job
    class prune_e2e_image_cache_yml mainWorkflow
    class prune_e2e_image_cache_yml_prune job
    class refresh_e2e_base_images_yml mainWorkflow
    class refresh_e2e_base_images_yml_refresh job
    class constrained_test_report_yml mainWorkflow
    class constrained_test_report_yml_constrained_test_report job
    class build_azure_cli_image_yml mainWorkflow
    class build_azure_cli_image_yml_build_and_push job
    class dast_scan_yml mainWorkflow
    class dast_scan_yml_setup job
    class reusable_build_info_yml reusable
    class reusable_build_info_yml_build_info job
    class dast_scan_yml_execute_dast_scan job
    class reusable_dast_yml reusable
    class reusable_dast_yml_zap_dast_scan job
```

### Workflow_dispatch Triggered Workflows

The `workflow_dispatch` trigger allows manual execution of workflows. Each workflow is shown
individually below:

#### Clean up Flexion Azure Resources

Manual execution of `azure-remove-branch.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    azure_remove_branch_yml["Clean up Flexion Azure Resources"]
    azure_remove_branch_yml_list["list"]
    azure_remove_branch_yml_check["check"]
    azure_remove_branch_yml_relay["relay"]
    azure_remove_branch_yml_notify["notify"]
    azure_remove_branch_yml_clean_up["clean-up"]
    azure_remove_branch_yml_assert_clean_state["assert-clean-state"]

    trigger_workflow_dispatch --> azure_remove_branch_yml
    azure_remove_branch_yml --> azure_remove_branch_yml_list
    azure_remove_branch_yml --> azure_remove_branch_yml_check
    azure_remove_branch_yml --> azure_remove_branch_yml_relay
    azure_remove_branch_yml --> azure_remove_branch_yml_notify
    azure_remove_branch_yml --> azure_remove_branch_yml_clean_up
    azure_remove_branch_yml --> azure_remove_branch_yml_assert_clean_state

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class azure_remove_branch_yml mainWorkflow
    class azure_remove_branch_yml_list job
    class azure_remove_branch_yml_check job
    class azure_remove_branch_yml_relay job
    class azure_remove_branch_yml_notify job
    class azure_remove_branch_yml_clean_up job
    class azure_remove_branch_yml_assert_clean_state job
```

#### Build Custom Azure CLI Runner Image

Manual execution of `build-azure-cli-image.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    build_azure_cli_image_yml["Build Custom Azure CLI Runner Image"]
    build_azure_cli_image_yml_build_and_push["build-and-push"]

    trigger_workflow_dispatch --> build_azure_cli_image_yml
    build_azure_cli_image_yml --> build_azure_cli_image_yml_build_and_push

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class build_azure_cli_image_yml mainWorkflow
    class build_azure_cli_image_yml_build_and_push job
```

#### Build Playwright msedge Image

Manual execution of `build-playwright-msedge-image.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    build_playwright_msedge_image_yml["Build Playwright msedge Image"]
    build_playwright_msedge_image_yml_build_and_push["build-and-push"]

    trigger_workflow_dispatch --> build_playwright_msedge_image_yml
    build_playwright_msedge_image_yml --> build_playwright_msedge_image_yml_build_and_push

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class build_playwright_msedge_image_yml mainWorkflow
    class build_playwright_msedge_image_yml_build_and_push job
```

#### Constrained Test Report

Manual execution of `constrained-test-report.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    constrained_test_report_yml["Constrained Test Report"]
    constrained_test_report_yml_constrained_test_report["Backend Constrained Test Report"]

    trigger_workflow_dispatch --> constrained_test_report_yml
    constrained_test_report_yml --> constrained_test_report_yml_constrained_test_report

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class constrained_test_report_yml mainWorkflow
    class constrained_test_report_yml_constrained_test_report job
```

#### Continuous Deployment

Manual execution of `continuous-deployment.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    continuous_deployment_yml["Continuous Deployment"]
    continuous_deployment_yml_setup["Setup"]
    reusable_build_info_yml["reusable-build-info.yml"]
    reusable_build_info_yml_build_info["Run Info"]
    continuous_deployment_yml_accessibility_test["accessibility-test"]
    reusable_accessibility_yml["reusable-accessibility.yml"]
    reusable_accessibility_yml_playwright_accessibility_test["playwright-accessibility-test"]
    continuous_deployment_yml_unit_test_frontend["unit-test-frontend"]
    reusable_unit_test_yml["reusable-unit-test.yml"]
    reusable_unit_test_yml_unit_test["Unit test ${{ inputs.path }}"]
    continuous_deployment_yml_unit_test_backend["unit-test-backend"]
    continuous_deployment_yml_unit_test_common["unit-test-common"]
    continuous_deployment_yml_knip["knip"]
    reusable_knip_yml["reusable-knip.yml"]
    reusable_knip_yml_knip["Knip"]
    continuous_deployment_yml_lint["lint"]
    reusable_lint_yml["reusable-lint.yml"]
    reusable_lint_yml_lint["Lint"]
    continuous_deployment_yml_typecheck["typecheck"]
    reusable_typecheck_yml["reusable-typecheck.yml"]
    reusable_typecheck_yml_typecheck["TypeScript"]
    continuous_deployment_yml_verify_bundle_deps["verify-bundle-deps"]
    reusable_verify_bundle_deps_yml["reusable-verify-bundle-deps.yml"]
    reusable_verify_bundle_deps_yml_verify_bundle_deps["Bundle Dependencies"]
    continuous_deployment_yml_security_scan["Security"]
    sub_security_scan_yml["sub-security-scan.yml"]
    sub_security_scan_yml_sca_scan["SCA Scan"]
    sub_security_scan_yml_sast_scan["SAST Scan"]
    continuous_deployment_yml_build["Build"]
    sub_build_yml["sub-build.yml"]
    sub_build_yml_build_frontend_predeployment["Build Frontend Predeployment"]
    reusable_build_frontend_yml["reusable-build-frontend.yml"]
    reusable_build_frontend_yml_build_frontend["build-frontend"]
    sub_build_yml_backend["backend"]
    continuous_deployment_yml_deploy["Cloud Resource Deployment"]
    sub_deploy_yml["sub-deploy.yml"]
    sub_deploy_yml_deploy_infra["Azure Infrastructure"]
    reusable_deploy_yml["reusable-deploy.yml"]
    reusable_deploy_yml_deploy_azure_infrastructure["deploy-azure-infrastructure"]
    sub_deploy_yml_build_frontend_deployment_artifact["Build Frontend for deployment"]
    sub_deploy_yml_deploy_supporting_infrastructure["Supporting Infrastructure"]
    reusable_infrastructure_deploy_yml["reusable-infrastructure-deploy.yml"]
    reusable_infrastructure_deploy_yml_deploy_log_analytics_workspace["deploy-log-analytics-workspace"]
    reusable_infrastructure_deploy_yml_deploy_db["deploy-db"]
    sub_deploy_yml_deploy_code_slot["Slot Code Deployment"]
    sub_deploy_code_slot_yml["sub-deploy-code-slot.yml"]
    sub_deploy_code_slot_yml_deploy_code["Slot Code Deployment"]
    sub_deploy_code_yml["sub-deploy-code.yml"]
    sub_deploy_code_yml_deploy_webapp["deploy-webapp"]
    sub_deploy_code_yml_deploy_api["deploy-api"]
    sub_deploy_code_yml_deploy_dataflows_app["deploy-dataflows-app"]
    sub_deploy_code_yml_endpoint_test_application["endpoint-test-application"]
    reusable_endpoint_test_yml["reusable-endpoint-test.yml"]
    reusable_endpoint_test_yml_endpoint_test_application["endpoint-test-application"]
    sub_deploy_code_yml_enable_access["enable-access"]
    sub_deploy_code_slot_yml_deploy_webapp_slot["deploy-webapp-slot"]
    sub_deploy_code_slot_yml_deploy_api_slot["deploy-api-slot"]
    sub_deploy_code_slot_yml_deploy_dataflows_slot["deploy-dataflows-slot"]
    sub_deploy_code_slot_yml_endpoint_test_application_slot["endpoint-test-application-slot"]
    sub_deploy_code_slot_yml_execute_e2e_test["execute-e2e-test"]
    reusable_e2e_yml["reusable-e2e.yml"]
    reusable_e2e_yml_playwright_e2e_test["playwright-e2e-test"]
    sub_deploy_code_slot_yml_swap_webapp_deployment_slot["swap-webapp-deployment-slot"]
    sub_deploy_code_slot_yml_swap_nodeapi_deployment_slot["swap-nodeapi-deployment-slot"]
    sub_deploy_code_slot_yml_swap_dataflows_app_deployment_slot["swap-dataflows-app-deployment-slot"]
    sub_deploy_code_slot_yml_endpoint_test_application_post_swap["endpoint-test-application-post-swap"]
    sub_deploy_code_slot_yml_enable_access["enable-access"]

    trigger_workflow_dispatch --> continuous_deployment_yml
    continuous_deployment_yml --> continuous_deployment_yml_setup
    reusable_build_info_yml --> reusable_build_info_yml_build_info
    continuous_deployment_yml_setup --> reusable_build_info_yml
    continuous_deployment_yml --> continuous_deployment_yml_accessibility_test
    reusable_accessibility_yml --> reusable_accessibility_yml_playwright_accessibility_test
    continuous_deployment_yml_accessibility_test --> reusable_accessibility_yml
    continuous_deployment_yml --> continuous_deployment_yml_unit_test_frontend
    reusable_unit_test_yml --> reusable_unit_test_yml_unit_test
    continuous_deployment_yml_unit_test_frontend --> reusable_unit_test_yml
    continuous_deployment_yml --> continuous_deployment_yml_unit_test_backend
    continuous_deployment_yml_unit_test_backend --> reusable_unit_test_yml
    continuous_deployment_yml --> continuous_deployment_yml_unit_test_common
    continuous_deployment_yml_unit_test_common --> reusable_unit_test_yml
    continuous_deployment_yml --> continuous_deployment_yml_knip
    reusable_knip_yml --> reusable_knip_yml_knip
    continuous_deployment_yml_knip --> reusable_knip_yml
    continuous_deployment_yml --> continuous_deployment_yml_lint
    reusable_lint_yml --> reusable_lint_yml_lint
    continuous_deployment_yml_lint --> reusable_lint_yml
    continuous_deployment_yml --> continuous_deployment_yml_typecheck
    reusable_typecheck_yml --> reusable_typecheck_yml_typecheck
    continuous_deployment_yml_typecheck --> reusable_typecheck_yml
    continuous_deployment_yml --> continuous_deployment_yml_verify_bundle_deps
    reusable_verify_bundle_deps_yml --> reusable_verify_bundle_deps_yml_verify_bundle_deps
    continuous_deployment_yml_verify_bundle_deps --> reusable_verify_bundle_deps_yml
    continuous_deployment_yml --> continuous_deployment_yml_security_scan
    sub_security_scan_yml --> sub_security_scan_yml_sca_scan
    sub_security_scan_yml --> sub_security_scan_yml_sast_scan
    continuous_deployment_yml_security_scan --> sub_security_scan_yml
    continuous_deployment_yml --> continuous_deployment_yml_build
    sub_build_yml --> sub_build_yml_build_frontend_predeployment
    reusable_build_frontend_yml --> reusable_build_frontend_yml_build_frontend
    sub_build_yml_build_frontend_predeployment --> reusable_build_frontend_yml
    sub_build_yml --> sub_build_yml_backend
    continuous_deployment_yml_build --> sub_build_yml
    continuous_deployment_yml --> continuous_deployment_yml_deploy
    sub_deploy_yml --> sub_deploy_yml_deploy_infra
    reusable_deploy_yml --> reusable_deploy_yml_deploy_azure_infrastructure
    sub_deploy_yml_deploy_infra --> reusable_deploy_yml
    sub_deploy_yml --> sub_deploy_yml_build_frontend_deployment_artifact
    sub_deploy_yml_build_frontend_deployment_artifact --> reusable_build_frontend_yml
    sub_deploy_yml --> sub_deploy_yml_deploy_supporting_infrastructure
    reusable_infrastructure_deploy_yml --> reusable_infrastructure_deploy_yml_deploy_log_analytics_workspace
    reusable_infrastructure_deploy_yml --> reusable_infrastructure_deploy_yml_deploy_db
    sub_deploy_yml_deploy_supporting_infrastructure --> reusable_infrastructure_deploy_yml
    sub_deploy_yml --> sub_deploy_yml_deploy_code_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_code
    sub_deploy_code_yml --> sub_deploy_code_yml_deploy_webapp
    sub_deploy_code_yml --> sub_deploy_code_yml_deploy_api
    sub_deploy_code_yml --> sub_deploy_code_yml_deploy_dataflows_app
    sub_deploy_code_yml --> sub_deploy_code_yml_endpoint_test_application
    reusable_endpoint_test_yml --> reusable_endpoint_test_yml_endpoint_test_application
    sub_deploy_code_yml_endpoint_test_application --> reusable_endpoint_test_yml
    sub_deploy_code_yml --> sub_deploy_code_yml_enable_access
    sub_deploy_code_slot_yml_deploy_code --> sub_deploy_code_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_webapp_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_api_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_deploy_dataflows_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_endpoint_test_application_slot
    sub_deploy_code_slot_yml_endpoint_test_application_slot --> reusable_endpoint_test_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_execute_e2e_test
    reusable_e2e_yml --> reusable_e2e_yml_playwright_e2e_test
    sub_deploy_code_slot_yml_execute_e2e_test --> reusable_e2e_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_swap_webapp_deployment_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_swap_nodeapi_deployment_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_swap_dataflows_app_deployment_slot
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_endpoint_test_application_post_swap
    sub_deploy_code_slot_yml_endpoint_test_application_post_swap --> reusable_endpoint_test_yml
    sub_deploy_code_slot_yml --> sub_deploy_code_slot_yml_enable_access
    sub_deploy_yml_deploy_code_slot --> sub_deploy_code_slot_yml
    continuous_deployment_yml_deploy --> sub_deploy_yml

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class continuous_deployment_yml mainWorkflow
    class continuous_deployment_yml_setup job
    class reusable_build_info_yml reusable
    class reusable_build_info_yml_build_info job
    class continuous_deployment_yml_accessibility_test job
    class reusable_accessibility_yml reusable
    class reusable_accessibility_yml_playwright_accessibility_test job
    class continuous_deployment_yml_unit_test_frontend job
    class reusable_unit_test_yml reusable
    class reusable_unit_test_yml_unit_test job
    class continuous_deployment_yml_unit_test_backend job
    class continuous_deployment_yml_unit_test_common job
    class continuous_deployment_yml_knip job
    class reusable_knip_yml reusable
    class reusable_knip_yml_knip job
    class continuous_deployment_yml_lint job
    class reusable_lint_yml reusable
    class reusable_lint_yml_lint job
    class continuous_deployment_yml_typecheck job
    class reusable_typecheck_yml reusable
    class reusable_typecheck_yml_typecheck job
    class continuous_deployment_yml_verify_bundle_deps job
    class reusable_verify_bundle_deps_yml reusable
    class reusable_verify_bundle_deps_yml_verify_bundle_deps job
    class continuous_deployment_yml_security_scan job
    class sub_security_scan_yml reusable
    class sub_security_scan_yml_sca_scan job
    class sub_security_scan_yml_sast_scan job
    class continuous_deployment_yml_build job
    class sub_build_yml reusable
    class sub_build_yml_build_frontend_predeployment job
    class reusable_build_frontend_yml reusable
    class reusable_build_frontend_yml_build_frontend job
    class sub_build_yml_backend job
    class continuous_deployment_yml_deploy job
    class sub_deploy_yml reusable
    class sub_deploy_yml_deploy_infra job
    class reusable_deploy_yml reusable
    class reusable_deploy_yml_deploy_azure_infrastructure job
    class sub_deploy_yml_build_frontend_deployment_artifact job
    class sub_deploy_yml_deploy_supporting_infrastructure job
    class reusable_infrastructure_deploy_yml reusable
    class reusable_infrastructure_deploy_yml_deploy_log_analytics_workspace job
    class reusable_infrastructure_deploy_yml_deploy_db job
    class sub_deploy_yml_deploy_code_slot job
    class sub_deploy_code_slot_yml reusable
    class sub_deploy_code_slot_yml_deploy_code job
    class sub_deploy_code_yml reusable
    class sub_deploy_code_yml_deploy_webapp job
    class sub_deploy_code_yml_deploy_api job
    class sub_deploy_code_yml_deploy_dataflows_app job
    class sub_deploy_code_yml_endpoint_test_application job
    class reusable_endpoint_test_yml reusable
    class reusable_endpoint_test_yml_endpoint_test_application job
    class sub_deploy_code_yml_enable_access job
    class sub_deploy_code_slot_yml_deploy_webapp_slot job
    class sub_deploy_code_slot_yml_deploy_api_slot job
    class sub_deploy_code_slot_yml_deploy_dataflows_slot job
    class sub_deploy_code_slot_yml_endpoint_test_application_slot job
    class sub_deploy_code_slot_yml_execute_e2e_test job
    class reusable_e2e_yml reusable
    class reusable_e2e_yml_playwright_e2e_test job
    class sub_deploy_code_slot_yml_swap_webapp_deployment_slot job
    class sub_deploy_code_slot_yml_swap_nodeapi_deployment_slot job
    class sub_deploy_code_slot_yml_swap_dataflows_app_deployment_slot job
    class sub_deploy_code_slot_yml_endpoint_test_application_post_swap job
    class sub_deploy_code_slot_yml_enable_access job
```

##### Continuous Deployment - Job Dependencies

This diagram shows the explicit and implicit dependencies between jobs in the continuous deployment
workflow:

```mermaid
flowchart LR
    subgraph "External Inputs"
        Secrets["Secrets"]
        Secrets_AZURE_SUBSCRIPTION["AZURE_SUBSCRIPTION"]
        Secrets_AZ_ACTION_GROUP_NAME["AZ_ACTION_GROUP_NAME"]
        Secrets_AZ_CLIENT_ID["AZ_CLIENT_ID"]
        Secrets_AZ_LOCATION["AZ_LOCATION"]
        Secrets_AZ_SECURITY_SCAN_CLIENT_ID["AZ_SECURITY_SCAN_CLIENT_ID"]
        Secrets_AZ_SQL_IDENTITY_NAME["AZ_SQL_IDENTITY_NAME"]
        Secrets_AZ_SQL_SERVER_NAME["AZ_SQL_SERVER_NAME"]
        Secrets_AZ_SUBSCRIPTION_ID["AZ_SUBSCRIPTION_ID"]
        Secrets_AZ_TENANT_ID["AZ_TENANT_ID"]
        Secrets_LD_DEVELOPMENT_CLIENT_ID["LD_DEVELOPMENT_CLIENT_ID"]
        Secrets_MSSQL_PASS["MSSQL_PASS"]
        Secrets_OKTA_PASSWORD["OKTA_PASSWORD"]
        Secrets_OKTA_USER_NAME["OKTA_USER_NAME"]
        Secrets_USTP_ISSUE_COLLECTOR_HASH["USTP_ISSUE_COLLECTOR_HASH"]
        Variables["Variables"]
        Variables_CAMS_BASE_PATH["CAMS_BASE_PATH"]
        Variables_CAMS_LAUNCH_DARKLY_ENV["CAMS_LAUNCH_DARKLY_ENV"]
        Variables_CAMS_SERVER_PORT["CAMS_SERVER_PORT"]
        Variables_CAMS_SERVER_PROTOCOL["CAMS_SERVER_PROTOCOL"]
    end

    subgraph continuous_deployment_workflow["Continuous Deployment"]
        subgraph setup_subgraph["Setup"]
            setup_vars["AZ_CLIENT_ID<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID"]
        end
        accessibility_test["accessibility-test"]
        unit_test_frontend["unit-test-frontend"]
        unit_test_backend["unit-test-backend"]
        unit_test_common["unit-test-common"]
        knip["knip"]
        lint["lint"]
        typecheck["typecheck"]
        verify_bundle_deps["verify-bundle-deps"]
        subgraph security_scan_subgraph["Security"]
            security_scan_vars["AZ_SECURITY_SCAN_CLIENT_ID<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID"]
        end
        subgraph build_subgraph["Build"]
            build_vars["AZ_CLIENT_ID<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID<br/>CAMS_BASE_PATH<br/>CAMS_LAUNCH_DARKLY_ENV<br/>CAMS_SERVER_PORT<br/>CAMS_SERVER_PROTOCOL<br/>LD_DEVELOPMENT_CLIENT_ID<br/>apiFunctionName<br/>dataflowsFunctionName<br/>ghaEnvironment<br/>webappName"]
        end
        subgraph deploy_subgraph["Cloud Resource Deployment"]
            deploy_vars["AZURE_SUBSCRIPTION<br/>AZ_ACTION_GROUP_NAME<br/>AZ_CLIENT_ID<br/>AZ_LOCATION<br/>AZ_SQL_IDENTITY_NAME<br/>AZ_SQL_SERVER_NAME<br/>AZ_SUBSCRIPTION_ID<br/>AZ_TENANT_ID<br/>LD_DEVELOPMENT_CLIENT_ID<br/>MSSQL_PASS<br/>OKTA_PASSWORD<br/>OKTA_USER_NAME<br/>USTP_ISSUE_COLLECTOR_HASH<br/>apiFunctionName<br/>dataflowsFunctionName<br/>deployVnet<br/>environmentHash<br/>ghaEnvironment<br/>initialDeployment<br/>stackName<br/>webappName"]
        end
    end

        Secrets --> Secrets_AZURE_SUBSCRIPTION
        Secrets --> Secrets_AZ_ACTION_GROUP_NAME
        Secrets --> Secrets_AZ_CLIENT_ID
        Secrets --> Secrets_AZ_LOCATION
        Secrets --> Secrets_AZ_SECURITY_SCAN_CLIENT_ID
        Secrets --> Secrets_AZ_SQL_IDENTITY_NAME
        Secrets --> Secrets_AZ_SQL_SERVER_NAME
        Secrets --> Secrets_AZ_SUBSCRIPTION_ID
        Secrets --> Secrets_AZ_TENANT_ID
        Secrets --> Secrets_LD_DEVELOPMENT_CLIENT_ID
        Secrets --> Secrets_MSSQL_PASS
        Secrets --> Secrets_OKTA_PASSWORD
        Secrets --> Secrets_OKTA_USER_NAME
        Secrets --> Secrets_USTP_ISSUE_COLLECTOR_HASH
        Variables --> Variables_CAMS_BASE_PATH
        Variables --> Variables_CAMS_LAUNCH_DARKLY_ENV
        Variables --> Variables_CAMS_SERVER_PORT
        Variables --> Variables_CAMS_SERVER_PROTOCOL
    Secrets_AZURE_SUBSCRIPTION -.-> deploy_subgraph
    Secrets_AZ_ACTION_GROUP_NAME -.-> deploy_subgraph
    Secrets_AZ_CLIENT_ID -.-> build_subgraph
    Secrets_AZ_CLIENT_ID -.-> deploy_subgraph
    Secrets_AZ_CLIENT_ID -.-> setup_subgraph
    Secrets_AZ_LOCATION -.-> deploy_subgraph
    Secrets_AZ_SECURITY_SCAN_CLIENT_ID -.-> security_scan_subgraph
    Secrets_AZ_SQL_IDENTITY_NAME -.-> deploy_subgraph
    Secrets_AZ_SQL_SERVER_NAME -.-> deploy_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> build_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> deploy_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> security_scan_subgraph
    Secrets_AZ_SUBSCRIPTION_ID -.-> setup_subgraph
    Secrets_AZ_TENANT_ID -.-> build_subgraph
    Secrets_AZ_TENANT_ID -.-> deploy_subgraph
    Secrets_AZ_TENANT_ID -.-> security_scan_subgraph
    Secrets_AZ_TENANT_ID -.-> setup_subgraph
    Secrets_LD_DEVELOPMENT_CLIENT_ID -.-> build_subgraph
    Secrets_LD_DEVELOPMENT_CLIENT_ID -.-> deploy_subgraph
    Secrets_MSSQL_PASS -.-> deploy_subgraph
    Secrets_OKTA_PASSWORD -.-> deploy_subgraph
    Secrets_OKTA_USER_NAME -.-> deploy_subgraph
    Secrets_USTP_ISSUE_COLLECTOR_HASH -.-> deploy_subgraph
    Variables_CAMS_BASE_PATH -.-> build_subgraph
    Variables_CAMS_LAUNCH_DARKLY_ENV -.-> build_subgraph
    Variables_CAMS_SERVER_PORT -.-> build_subgraph
    Variables_CAMS_SERVER_PROTOCOL -.-> build_subgraph
    accessibility_test ==>|"needs"| deploy_subgraph
    build_subgraph ==>|"needs"| deploy_subgraph
    knip ==>|"needs"| deploy_subgraph
    lint ==>|"needs"| deploy_subgraph
    security_scan_subgraph ==>|"needs"| deploy_subgraph
    setup_subgraph ==>|"needs"| build_subgraph
    setup_subgraph ==>|"needs"| deploy_subgraph
    typecheck ==>|"needs"| deploy_subgraph
    unit_test_backend ==>|"needs"| deploy_subgraph
    unit_test_common ==>|"needs"| deploy_subgraph
    unit_test_frontend ==>|"needs"| deploy_subgraph
    verify_bundle_deps ==>|"needs"| deploy_subgraph

    classDef external fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,fill-opacity:0.15,stroke:#f3e5f5,stroke-width:1px,color:#ffffff
    classDef jobSubgraph fill:#f1f8e9,stroke:#33691e,stroke-width:2px,color:#000000
    class continuous_deployment_workflow mainWorkflow
    class Secrets external
    class Variables external
    class accessibility_test job
    class build_subgraph jobSubgraph
    class deploy_subgraph jobSubgraph
    class knip job
    class lint job
    class security_scan_subgraph jobSubgraph
    class setup_subgraph jobSubgraph
    class typecheck job
    class unit_test_backend job
    class unit_test_common job
    class unit_test_frontend job
    class verify_bundle_deps job
```

#### Stand Alone DAST Scan

Manual execution of `dast-scan.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    dast_scan_yml["Stand Alone DAST Scan"]
    dast_scan_yml_setup["Setup"]
    reusable_build_info_yml["reusable-build-info.yml"]
    reusable_build_info_yml_build_info["Run Info"]
    dast_scan_yml_execute_dast_scan["execute-dast-scan"]
    reusable_dast_yml["reusable-dast.yml"]
    reusable_dast_yml_zap_dast_scan["zap-dast-scan"]

    trigger_workflow_dispatch --> dast_scan_yml
    dast_scan_yml --> dast_scan_yml_setup
    reusable_build_info_yml --> reusable_build_info_yml_build_info
    dast_scan_yml_setup --> reusable_build_info_yml
    dast_scan_yml --> dast_scan_yml_execute_dast_scan
    reusable_dast_yml --> reusable_dast_yml_zap_dast_scan
    dast_scan_yml_execute_dast_scan --> reusable_dast_yml

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class dast_scan_yml mainWorkflow
    class dast_scan_yml_setup job
    class reusable_build_info_yml reusable
    class reusable_build_info_yml_build_info job
    class dast_scan_yml_execute_dast_scan job
    class reusable_dast_yml reusable
    class reusable_dast_yml_zap_dast_scan job
```

#### Deploy DORA Metrics Storage

Manual execution of `deploy-dora-metrics-storage.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    deploy_dora_metrics_storage_yml["Deploy DORA Metrics Storage"]
    deploy_dora_metrics_storage_yml_deploy_storage["Deploy DORA Metrics Storage"]

    trigger_workflow_dispatch --> deploy_dora_metrics_storage_yml
    deploy_dora_metrics_storage_yml --> deploy_dora_metrics_storage_yml_deploy_storage

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class deploy_dora_metrics_storage_yml mainWorkflow
    class deploy_dora_metrics_storage_yml_deploy_storage job
```

#### Deploy GitHub Pages

Manual execution of `deploy-pages.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    deploy_pages_yml["Deploy GitHub Pages"]
    deploy_pages_yml_build["build"]
    deploy_pages_yml_deploy["deploy"]
    deploy_pages_yml_post_headline["Post DORA headline to Slack"]

    trigger_workflow_dispatch --> deploy_pages_yml
    deploy_pages_yml --> deploy_pages_yml_build
    deploy_pages_yml --> deploy_pages_yml_deploy
    deploy_pages_yml --> deploy_pages_yml_post_headline

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class deploy_pages_yml mainWorkflow
    class deploy_pages_yml_build job
    class deploy_pages_yml_deploy job
    class deploy_pages_yml_post_headline job
```

#### Deploy Security Scan Storage

Manual execution of `deploy-security-scan-storage.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    deploy_security_scan_storage_yml["Deploy Security Scan Storage"]
    deploy_security_scan_storage_yml_deploy_storage["Deploy Scan Storage"]

    trigger_workflow_dispatch --> deploy_security_scan_storage_yml
    deploy_security_scan_storage_yml --> deploy_security_scan_storage_yml_deploy_storage

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class deploy_security_scan_storage_yml mainWorkflow
    class deploy_security_scan_storage_yml_deploy_storage job
```

#### Deploy SQL Private Link Hub

Manual execution of `deploy-sql-hub.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    deploy_sql_hub_yml["Deploy SQL Private Link Hub"]
    deploy_sql_hub_yml_deploy_sql_hub["Deploy SQL Private Link Hub"]

    trigger_workflow_dispatch --> deploy_sql_hub_yml
    deploy_sql_hub_yml --> deploy_sql_hub_yml_deploy_sql_hub

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class deploy_sql_hub_yml mainWorkflow
    class deploy_sql_hub_yml_deploy_sql_hub job
```

#### DORA Metrics

Manual execution of `dora-metrics.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    dora_metrics_yml["DORA Metrics"]
    dora_metrics_yml_deployment_frequency["Report deployment frequency"]
    reusable_dora_metrics_report_yml["reusable-dora-metrics-report.yml"]
    reusable_dora_metrics_report_yml_report["report"]
    dora_metrics_yml_change_lead_time["Report change lead time"]
    dora_metrics_yml_change_failure_rate["Report change failure rate"]
    dora_metrics_yml_mttr["Report mean time to restore"]
    dora_metrics_yml_history["Download stored runs"]
    dora_metrics_yml_docs_page["Render docs page"]
    dora_metrics_yml_publish["Publish reports to storage"]

    trigger_workflow_dispatch --> dora_metrics_yml
    dora_metrics_yml --> dora_metrics_yml_deployment_frequency
    reusable_dora_metrics_report_yml --> reusable_dora_metrics_report_yml_report
    dora_metrics_yml_deployment_frequency --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_change_lead_time
    dora_metrics_yml_change_lead_time --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_change_failure_rate
    dora_metrics_yml_change_failure_rate --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_mttr
    dora_metrics_yml_mttr --> reusable_dora_metrics_report_yml
    dora_metrics_yml --> dora_metrics_yml_history
    dora_metrics_yml --> dora_metrics_yml_docs_page
    dora_metrics_yml --> dora_metrics_yml_publish

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class dora_metrics_yml mainWorkflow
    class dora_metrics_yml_deployment_frequency job
    class reusable_dora_metrics_report_yml reusable
    class reusable_dora_metrics_report_yml_report job
    class dora_metrics_yml_change_lead_time job
    class dora_metrics_yml_change_failure_rate job
    class dora_metrics_yml_mttr job
    class dora_metrics_yml_history job
    class dora_metrics_yml_docs_page job
    class dora_metrics_yml_publish job
```

#### Stand Alone E2E Test Runs

Manual execution of `e2e-test.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    e2e_test_yml["Stand Alone E2E Test Runs"]
    e2e_test_yml_setup["Setup"]
    reusable_build_info_yml["reusable-build-info.yml"]
    reusable_build_info_yml_build_info["Run Info"]
    e2e_test_yml_execute_e2e_test["execute-e2e-test"]
    reusable_e2e_yml["reusable-e2e.yml"]
    reusable_e2e_yml_playwright_e2e_test["playwright-e2e-test"]

    trigger_workflow_dispatch --> e2e_test_yml
    e2e_test_yml --> e2e_test_yml_setup
    reusable_build_info_yml --> reusable_build_info_yml_build_info
    e2e_test_yml_setup --> reusable_build_info_yml
    e2e_test_yml --> e2e_test_yml_execute_e2e_test
    reusable_e2e_yml --> reusable_e2e_yml_playwright_e2e_test
    e2e_test_yml_execute_e2e_test --> reusable_e2e_yml

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class e2e_test_yml mainWorkflow
    class e2e_test_yml_setup job
    class reusable_build_info_yml reusable
    class reusable_build_info_yml_build_info job
    class e2e_test_yml_execute_e2e_test job
    class reusable_e2e_yml reusable
    class reusable_e2e_yml_playwright_e2e_test job
```

#### Pull Request E2E Validation

Manual execution of `pr-validation.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    pr_validation_yml["Pull Request E2E Validation"]
    pr_validation_yml_run_e2e_tests["run-e2e-tests"]

    trigger_workflow_dispatch --> pr_validation_yml
    pr_validation_yml --> pr_validation_yml_run_e2e_tests

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class pr_validation_yml mainWorkflow
    class pr_validation_yml_run_e2e_tests job
```

#### Prune E2E Image Cache

Manual execution of `prune-e2e-image-cache.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    prune_e2e_image_cache_yml["Prune E2E Image Cache"]
    prune_e2e_image_cache_yml_prune["Delete e2e-deps images older than 30 days"]

    trigger_workflow_dispatch --> prune_e2e_image_cache_yml
    prune_e2e_image_cache_yml --> prune_e2e_image_cache_yml_prune

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class prune_e2e_image_cache_yml mainWorkflow
    class prune_e2e_image_cache_yml_prune job
```

#### Refresh E2E Base Image Cache

Manual execution of `refresh-e2e-base-images.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    refresh_e2e_base_images_yml["Refresh E2E Base Image Cache"]
    refresh_e2e_base_images_yml_refresh["Re-cache upstream base images to ghcr.io"]

    trigger_workflow_dispatch --> refresh_e2e_base_images_yml
    refresh_e2e_base_images_yml --> refresh_e2e_base_images_yml_refresh

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class refresh_e2e_base_images_yml mainWorkflow
    class refresh_e2e_base_images_yml_refresh job
```

#### NPM Package Updates

Manual execution of `update-dependencies.yml`

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    update_dependencies_yml["NPM Package Updates"]
    update_dependencies_yml_update_all["Update all NPM projects"]

    trigger_workflow_dispatch --> update_dependencies_yml
    update_dependencies_yml --> update_dependencies_yml_update_all

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_dispatch trigger
    class update_dependencies_yml mainWorkflow
    class update_dependencies_yml_update_all job
```

### Workflow_run Triggered Workflows

Workflows triggered by `workflow_run`:

- **Deploy GitHub Pages** (`deploy-pages.yml`)
- **slack-notification** (`slack-notification.yml`)

```mermaid
flowchart LR
    trigger_workflow_run(["workflow_run"])
    deploy_pages_yml["Deploy GitHub Pages"]
    deploy_pages_yml_build["build"]
    deploy_pages_yml_deploy["deploy"]
    deploy_pages_yml_post_headline["Post DORA headline to Slack"]
    slack_notification_yml["slack-notification"]
    slack_notification_yml_notify["notify"]

    trigger_workflow_run --> deploy_pages_yml
    deploy_pages_yml --> deploy_pages_yml_build
    deploy_pages_yml --> deploy_pages_yml_deploy
    deploy_pages_yml --> deploy_pages_yml_post_headline
    trigger_workflow_run --> slack_notification_yml
    slack_notification_yml --> slack_notification_yml_notify

    classDef reusable fill:#e1f5fe,stroke:#01579b,stroke-width:2px,color:#000000
    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000
    classDef job fill:#f1f8e9,stroke:#33691e,stroke-width:1px,color:#000000

    class trigger_workflow_run trigger
    class deploy_pages_yml mainWorkflow
    class deploy_pages_yml_build job
    class deploy_pages_yml_deploy job
    class deploy_pages_yml_post_headline job
    class slack_notification_yml mainWorkflow
    class slack_notification_yml_notify job
```

## Overview: All Triggers and Main Workflows

```mermaid
flowchart LR
    trigger_workflow_dispatch(["workflow_dispatch"])
    deploy_sql_hub_yml["Deploy SQL Private Link Hub"]
    deploy_dora_metrics_storage_yml["Deploy DORA Metrics Storage"]
    build_playwright_msedge_image_yml["Build Playwright msedge Image"]
    deploy_security_scan_storage_yml["Deploy Security Scan Storage"]
    dora_metrics_yml["DORA Metrics"]
    deploy_pages_yml["Deploy GitHub Pages"]
    e2e_test_yml["Stand Alone E2E Test Runs"]
    azure_remove_branch_yml["Clean up Flexion Azure Resources"]
    prune_e2e_image_cache_yml["Prune E2E Image Cache"]
    refresh_e2e_base_images_yml["Refresh E2E Base Image Cache"]
    pr_validation_yml["Pull Request E2E Validation"]
    constrained_test_report_yml["Constrained Test Report"]
    continuous_deployment_yml["Continuous Deployment"]
    build_azure_cli_image_yml["Build Custom Azure CLI Runner Image"]
    dast_scan_yml["Stand Alone DAST Scan"]
    update_dependencies_yml["NPM Package Updates"]
    trigger_schedule(["schedule"])
    build_playwright_msedge_image_yml["Build Playwright msedge Image"]
    dora_metrics_yml["DORA Metrics"]
    azure_remove_branch_yml["Clean up Flexion Azure Resources"]
    prune_e2e_image_cache_yml["Prune E2E Image Cache"]
    refresh_e2e_base_images_yml["Refresh E2E Base Image Cache"]
    constrained_test_report_yml["Constrained Test Report"]
    build_azure_cli_image_yml["Build Custom Azure CLI Runner Image"]
    dast_scan_yml["Stand Alone DAST Scan"]
    trigger_push(["push"])
    build_playwright_msedge_image_yml["Build Playwright msedge Image"]
    deploy_pages_yml["Deploy GitHub Pages"]
    launchdarkly_code_references_yml["LaunchDarkly Code References"]
    continuous_deployment_yml["Continuous Deployment"]
    trigger_workflow_run(["workflow_run"])
    deploy_pages_yml["Deploy GitHub Pages"]
    slack_notification_yml["slack-notification"]
    trigger_delete(["delete"])
    azure_remove_branch_yml["Clean up Flexion Azure Resources"]
    trigger_pull_request(["pull_request"])
    pr_validation_yml["Pull Request E2E Validation"]

    trigger_workflow_dispatch --> deploy_sql_hub_yml
    trigger_workflow_dispatch --> deploy_dora_metrics_storage_yml
    trigger_workflow_dispatch --> build_playwright_msedge_image_yml
    trigger_workflow_dispatch --> deploy_security_scan_storage_yml
    trigger_workflow_dispatch --> dora_metrics_yml
    trigger_workflow_dispatch --> deploy_pages_yml
    trigger_workflow_dispatch --> e2e_test_yml
    trigger_workflow_dispatch --> azure_remove_branch_yml
    trigger_workflow_dispatch --> prune_e2e_image_cache_yml
    trigger_workflow_dispatch --> refresh_e2e_base_images_yml
    trigger_workflow_dispatch --> pr_validation_yml
    trigger_workflow_dispatch --> constrained_test_report_yml
    trigger_workflow_dispatch --> continuous_deployment_yml
    trigger_workflow_dispatch --> build_azure_cli_image_yml
    trigger_workflow_dispatch --> dast_scan_yml
    trigger_workflow_dispatch --> update_dependencies_yml
    trigger_schedule --> build_playwright_msedge_image_yml
    trigger_schedule --> dora_metrics_yml
    trigger_schedule --> azure_remove_branch_yml
    trigger_schedule --> prune_e2e_image_cache_yml
    trigger_schedule --> refresh_e2e_base_images_yml
    trigger_schedule --> constrained_test_report_yml
    trigger_schedule --> build_azure_cli_image_yml
    trigger_schedule --> dast_scan_yml
    trigger_push --> build_playwright_msedge_image_yml
    trigger_push --> deploy_pages_yml
    trigger_push --> launchdarkly_code_references_yml
    trigger_push --> continuous_deployment_yml
    trigger_workflow_run --> deploy_pages_yml
    trigger_workflow_run --> slack_notification_yml
    trigger_delete --> azure_remove_branch_yml
    trigger_pull_request --> pr_validation_yml

    classDef mainWorkflow fill:#f3e5f5,stroke:#4a148c,stroke-width:2px,color:#000000
    classDef trigger fill:#fff3e0,stroke:#e65100,stroke-width:2px,color:#000000

    class trigger_workflow_dispatch trigger
    class trigger_schedule trigger
    class trigger_push trigger
    class trigger_workflow_run trigger
    class trigger_delete trigger
    class trigger_pull_request trigger
    class deploy_sql_hub_yml mainWorkflow
    class deploy_dora_metrics_storage_yml mainWorkflow
    class build_playwright_msedge_image_yml mainWorkflow
    class deploy_security_scan_storage_yml mainWorkflow
    class dora_metrics_yml mainWorkflow
    class active_issue_notification_yml mainWorkflow
    class deploy_pages_yml mainWorkflow
    class e2e_test_yml mainWorkflow
    class azure_remove_branch_yml mainWorkflow
    class prune_e2e_image_cache_yml mainWorkflow
    class refresh_e2e_base_images_yml mainWorkflow
    class pr_validation_yml mainWorkflow
    class launchdarkly_code_references_yml mainWorkflow
    class constrained_test_report_yml mainWorkflow
    class continuous_deployment_yml mainWorkflow
    class build_azure_cli_image_yml mainWorkflow
    class dast_scan_yml mainWorkflow
    class update_dependencies_yml mainWorkflow
    class slack_notification_yml mainWorkflow
```

## Workflow Details

### Main Workflows

- **Deploy SQL Private Link Hub** (`deploy-sql-hub.yml`)
  - Triggers: workflow_dispatch
  - Jobs: 1
- **Deploy DORA Metrics Storage** (`deploy-dora-metrics-storage.yml`)
  - Triggers: workflow_dispatch
  - Jobs: 1
- **Build Playwright msedge Image** (`build-playwright-msedge-image.yml`)
  - Triggers: schedule, workflow_dispatch, push
  - Jobs: 1
- **Deploy Security Scan Storage** (`deploy-security-scan-storage.yml`)
  - Triggers: workflow_dispatch
  - Jobs: 1
- **DORA Metrics** (`dora-metrics.yml`)
  - Triggers: schedule, workflow_dispatch
  - Jobs: 7
- **Active Issue Notification** (`active-issue-notification.yml`)
  - Jobs: 1
- **Deploy GitHub Pages** (`deploy-pages.yml`)
  - Triggers: push, workflow_run, workflow_dispatch
  - Jobs: 3
- **Stand Alone E2E Test Runs** (`e2e-test.yml`)
  - Triggers: workflow_dispatch
  - Jobs: 2
- **Clean up Flexion Azure Resources** (`azure-remove-branch.yml`)
  - Triggers: delete, schedule, workflow_dispatch
  - Jobs: 6
- **Prune E2E Image Cache** (`prune-e2e-image-cache.yml`)
  - Triggers: schedule, workflow_dispatch
  - Jobs: 1
- **Refresh E2E Base Image Cache** (`refresh-e2e-base-images.yml`)
  - Triggers: schedule, workflow_dispatch
  - Jobs: 1
- **Pull Request E2E Validation** (`pr-validation.yml`)
  - Triggers: pull_request, workflow_dispatch
  - Jobs: 1
- **LaunchDarkly Code References** (`launchdarkly-code-references.yml`)
  - Triggers: push
  - Jobs: 1
- **Constrained Test Report** (`constrained-test-report.yml`)
  - Triggers: schedule, workflow_dispatch
  - Jobs: 1
- **Continuous Deployment** (`continuous-deployment.yml`)
  - Triggers: push, workflow_dispatch
  - Jobs: 12
- **Build Custom Azure CLI Runner Image** (`build-azure-cli-image.yml`)
  - Triggers: schedule, workflow_dispatch
  - Jobs: 1
- **Stand Alone DAST Scan** (`dast-scan.yml`)
  - Triggers: schedule, workflow_dispatch
  - Jobs: 2
- **NPM Package Updates** (`update-dependencies.yml`)
  - Triggers: workflow_dispatch
  - Jobs: 1
- **slack-notification** (`slack-notification.yml`)
  - Triggers: workflow_run
  - Jobs: 1

### Reusable Workflows

- **Reusable DORA metrics report** (`reusable-dora-metrics-report.yml`)
  - Jobs: 1
- **Provision and Configure Cloud Resources** (`sub-deploy.yml`)
  - Jobs: 4
- **Verify Bundle Dependencies** (`reusable-verify-bundle-deps.yml`)
  - Jobs: 1
- **Security** (`sub-security-scan.yml`)
  - Jobs: 2
- **Knip Unused Code Check** (`reusable-knip.yml`)
  - Jobs: 1
- **Azure Deployment - Supporting Infrastructure** (`reusable-infrastructure-deploy.yml`)
  - Jobs: 2
- **End-to-end Tests** (`reusable-e2e.yml`)
  - Jobs: 1
- **TypeScript Type Check** (`reusable-typecheck.yml`)
  - Jobs: 1
- **Deploy code for slot** (`sub-deploy-code-slot.yml`)
  - Jobs: 11
- **Endpoint Tests** (`reusable-endpoint-test.yml`)
  - Jobs: 1
- **Azure Deployment - Infrastructure** (`reusable-deploy.yml`)
  - Jobs: 1
- **End-to-end Tests** (`reusable-accessibility.yml`)
  - Jobs: 1
- **Deploy code** (`sub-deploy-code.yml`)
  - Jobs: 5
- **Execute Node Project Unit Tests** (`reusable-unit-test.yml`)
  - Jobs: 1
- **Build Frontend** (`reusable-build-frontend.yml`)
  - Jobs: 1
- **Build** (`sub-build.yml`)
  - Jobs: 2
- **ESLint** (`reusable-lint.yml`)
  - Jobs: 1
- **Build Info** (`reusable-build-info.yml`)
  - Jobs: 1
- **DAST Scan** (`reusable-dast.yml`)
  - Jobs: 1
